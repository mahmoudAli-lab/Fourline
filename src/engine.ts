import { checkBudget } from "./usage.js";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { atomic, duration, git, locked, message, now, read, stat } from "./core.js";
import {
  gates,
  member,
  requireThat,
  reviewers,
  roles,
  type Config,
  type Job,
  type LogEvent,
  type Options,
  type Output,
  type Provider,
  type Role,
} from "./model.js";
import { jobId, Project, validate } from "./project.js";
import { apiSettings, invoke, parse, prompt, type Invoke } from "./providers.js";
import {
  checkIdentity,
  checkRequestedModels,
  checkReviewEvidence,
  providerFor,
  writers,
} from "./review.js";
import { addTree, apply, changed, matches, patch, safePath, source, verify } from "./workspace.js";
import { assertCurrent } from "./issues.js";
import { report, runChecks } from "./checks.js";

export function event(job: Job, action: string, details: Partial<LogEvent> = {}) {
  job.history.push({ ...details, at: now(), action });
}
export async function create(
  project: Project,
  id: string,
  task: string,
  opts: Options = {},
  previousConfig?: Config,
): Promise<Job> {
  jobId(id);
  requireThat(
    task.trim() && task.length <= 16000,
    "Supply a nonempty task up to 16,000 characters.",
  );
  const config = previousConfig ?? project.snapshot(opts);
  checkRequestedModels(config);
  return locked(project.lock(id), () => {
    const folder = project.files(id);
    requireThat(!stat(folder), "Job " + id + " exists. Choose another ID or resume it.");
    const base = opts.ci?.commit ?? git(project.root, "rev-parse", "--verify", "HEAD");
    const include = [...new Set(opts.include)];
    for (const file of include) {
      safePath(project.root, file);
      requireThat(
        git(project.root, "--literal-pathspecs", "ls-tree", "-z", base, "--", file),
        "Expected a tracked source at " + file,
      );
    }
    const job: Job = {
      version: opts.ci ? 2 : config.version,
      id,
      request: opts.issue ? task : task.trim(),
      include,
      base,
      baseBranch: opts.ci?.branch ?? git(project.root, "branch", "--show-current"),
      tree: git(project.root, "rev-parse", base + "^{tree}"),
      worktree: join(project.trees, id),
      branch: "fourline/" + id,
      stage: "intake",
      round: 1,
      created: now(),
      updated: now(),
      config,
      ci: opts.ci,
      issue: opts.issue,
      issueDigest: opts.issueDigest,
      revises: opts.revises,
      origin: opts.origin,
      outputs: {},
      history: [],
      feedback: [],
      findings: [],
      checkSummary: [],
      reviewers: [],
    };
    const root = addTree(project, job);
    try {
      let size = 0;
      for (const file of include) {
        size += source(root, file).length;
        requireThat(size <= 120000, "Selected source exceeds 120,000 characters.");
      }
    } catch (e) {
      git(project.root, "worktree", "remove", root);
      git(project.root, "branch", "-D", job.branch);
      throw e;
    }
    event(job, "created", { revision: base, issueDigest: job.issueDigest, target: job.revises });
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    atomic(join(folder, "request.md"), job.request + "\n");
    project.save(job);
    return job;
  });
}
function failRound(job: Job) {
  if (job.round <= job.config.maxRepairs) {
    job.round++;
    job.stage = "repair";
  } else job.stage = "blocked";
}
function ready(project: Project, job: Job) {
  job.touched = changed(job);
  if (!job.touched.length) {
    job.stage = "blocked";
    job.findings = ["No changes proposed. Review the selected context and task."];
    return;
  }
  atomic(join(project.files(job.id), "changes.patch"), patch(job, true));
  job.stage = "approve-checks";
}
function advance(project: Project, job: Job, role: Role, data: Output, edits?: unknown[]) {
  if (role === "intake") {
    job.stage =
      data.decision === "accept"
        ? "story"
        : data.decision === "clarify"
          ? "needs-info"
          : "declined";
  } else if (role === "story" || role === "plan") {
    job.stage = role === "story" ? "approve-story" : "approve-plan";
  } else if (member(writers, role)) {
    const previous = job.tree;
    apply(job, edits);
    job.touched = changed(job);
    if (role === "backend" && job.outputs.intake?.area === "fullstack") job.stage = "frontend";
    else if (role === "backend" || role === "frontend") job.stage = "tests";
    else if (role === "repair" && previous === job.tree) {
      job.stage = "blocked";
      job.findings.push(data.summary);
    } else if (role === "repair" && job.ci && job.round === 1) job.stage = "tests";
    else ready(project, job);
  } else if (member(reviewers, role)) {
    if (data.verdict === "changes") job.findings.push(role + ": " + data.summary);
    const next = job.reviewers.indexOf(role) + 1;
    requireThat(next > 0, "Invalid review queue.");
    if (next < job.reviewers.length) job.stage = job.reviewers[next];
    else if (job.findings.length) failRound(job);
    else job.stage = "approve-commit";
  }
}
async function runRole(
  project: Project,
  job: Job,
  role: Role,
  response?: string,
  fixture?: Invoke,
) {
  const folder = project.files(job.id),
    file = join(folder, "prompt.md"),
    message = prompt(job, role);
  let provider: string = providerFor(job, role),
    raw: string,
    usage: Partial<LogEvent> = {};
  if (response !== undefined) {
    requireThat(
      job.waiting === role && stat(file)?.isFile(),
      "There is no pending manual prompt for this role.",
    );
    requireThat(read(file) === message, "The prompt changed. Run the job again to refresh it.");
    raw = response;
    provider = "manual";
  } else {
    atomic(file, message);
    if (provider === "manual" && !fixture) {
      job.waiting = role;
      project.save(job);
      return false;
    }
    // Persist an in-flight call before a potentially billable operation.
    // If response validation fails, the attempt still counts on the next run.
    if (!fixture) {
      const model =
        provider === "openai" || provider === "anthropic"
          ? apiSettings(provider, member(reviewers, role) ? job.config.reviewModel : undefined)
              .model
          : undefined;
      checkBudget(job, provider, model);
      event(job, "provider-attempt", { provider, target: role, round: job.round });
      project.save(job);
    }
    const start = performance.now();
    const result = await (fixture ?? invoke)(job, role, message);
    raw = result.raw;
    usage = { ...result.usage, seconds: duration(start) };
    if (fixture) provider = "demo";
    else {
      Object.assign(job.history.at(-1)!, usage);
      project.save(job);
      if (result.error) throw new Error(result.error);
      // The completed role replaces this entry in the next atomic save.
      job.history.pop();
    }
  }
  verify(job);
  checkIdentity(job, role, provider, usage.model);
  const { edits, ...doc } = parse(role, raw);
  const round = job.round;
  advance(project, job, role, doc, edits);
  delete job.waiting;
  job.outputs[role] = doc;
  event(job, role, {
    ...usage,
    provider,
    tree: job.tree,
    round,
    passed: doc.verdict === undefined ? undefined : doc.verdict === "pass",
  });
  atomic(
    join(folder, String(job.history.length).padStart(3, "0") + "-" + role + ".md"),
    doc.summary + "\n",
  );
  if (job.stage === "approve-commit") atomic(join(folder, "pull-request.md"), report(job));
  project.save(job);
  return true;
}
function gate(project: Project, job: Job) {
  try {
    job.findings = runChecks(project, job);
  } catch (error) {
    if (!job.config.execution) throw error;
    job.stage = "blocked";
    job.lastLog = join(project.files(job.id), "checks-" + job.round + ".log");
    atomic(job.lastLog, message(error) + "\n");
    job.findings = [
      "Docker verification stopped. Inspect the check log, fix the environment and use fourline recheck " +
        job.id +
        ".",
    ];
    event(job, "checks", { passed: false, tree: job.tree, commands: job.checkSummary });
    project.save(job);
    return;
  }
  event(job, "checks", {
    passed: !job.findings.length,
    tree: job.tree,
    commands: job.checkSummary,
  });
  if (job.findings.length) failRound(job);
  else {
    const intake = job.outputs.intake!,
      touched = job.touched ?? [];
    job.reviewers = ["review"];
    if (intake.risk !== "low" || touched.some((n) => matches(n, job.config.securityGlobs)))
      job.reviewers.push("security");
    if (
      intake.area !== "backend" ||
      touched.some((n) => /\.(tsx|jsx|vue|html|svelte|razor)$/i.test(n))
    )
      job.reviewers.push("accessibility");
    job.stage = "review";
    job.verifiedTree = job.tree;
  }
  project.save(job);
}
function approve(project: Project, job: Job, step: string) {
  requireThat(
    Object.hasOwn(gates, job.stage) && gates[job.stage as keyof typeof gates] === step,
    "Cannot approve " + step + " from " + job.stage + ".",
  );
  const root = verify(job);
  if (step === "story") job.stage = "plan";
  else if (step === "plan") {
    if (job.ci) {
      job.findings = [job.request];
      job.stage = "repair";
    } else job.stage = job.outputs.intake?.area === "frontend" ? "frontend" : "backend";
  } else if (step === "checks") {
    job.authorizedTree = job.tree;
    job.stage = "checks";
  } else if (step === "commit") {
    requireThat(
      job.tree === job.verifiedTree &&
        job.tree === job.authorizedTree &&
        job.checkSummary.length === job.config.checks.length &&
        job.checkSummary.every((c) => c.exit === 0) &&
        !job.findings.length &&
        job.reviewers.includes("review") &&
        job.reviewers.every((r) => job.outputs[r]?.verdict === "pass"),
      "Current changes require checks and passing reviews.",
    );
    checkReviewEvidence(job);
    git(root, "commit", "-m", "Implement reviewed task " + job.id);
    job.commit = git(root, "rev-parse", "HEAD");
    job.stage = "committed";
    if (git(root, "rev-parse", "HEAD^{tree}") !== job.tree) {
      job.stage = "blocked";
      job.findings = ["A commit hook changed the approved tree. Inspect the local commit."];
    }
  }
  event(job, "approved-" + step, { tree: job.tree, issueDigest: job.issueDigest });
  project.save(job);
}
function feedback(project: Project, job: Job, note: string) {
  requireThat(note.trim() && note.length <= 8000, "Enter feedback of 1–8,000 characters.");
  verify(job);
  if (["needs-info", "declined", "approve-story", "approve-plan"].includes(job.stage)) {
    job.outputs = {};
    job.stage = "intake";
  } else if (["approve-checks", "approve-commit", "blocked"].includes(job.stage) && !job.commit) {
    job.findings.push(note);
    job.stage = "repair";
    job.round++;
  } else throw new Error("Feedback is available at a human decision or a blocked task.");
  job.feedback.push(note);
  event(job, "feedback", { round: job.round });
  project.save(job);
}
export function operate(
  project: Project,
  id: string,
  opts: {
    step?: string;
    note?: string;
    recheck?: boolean;
    response?: string;
    fixture?: Invoke;
  } = {},
) {
  return locked(project.lock(id), async () => {
    const job = project.read(id);
    assertCurrent(project, job);
    checkRequestedModels(job.config);
    if (opts.step !== undefined) approve(project, job, opts.step);
    else if (opts.note !== undefined) feedback(project, job, opts.note);
    else if (opts.recheck) {
      requireThat(
        job.stage === "blocked" && job.touched?.length && !job.commit,
        "Recheck requires an uncommitted blocked change.",
      );
      verify(job);
      job.round++;
      ready(project, job);
      event(job, "recheck-requested");
      project.save(job);
    }
    let response = opts.response;
    requireThat(
      response === undefined || job.waiting,
      "No pending manual prompt. Run the job first.",
    );
    while (job.stage === "checks" || member(roles, job.stage)) {
      verify(job);
      if (job.stage === "checks") gate(project, job);
      else if (!(await runRole(project, job, job.stage, response, opts.fixture))) break;
      response = undefined;
    }
    return job;
  });
}
export function switchProvider(project: Project, id: string, provider: Provider, role?: Role) {
  return locked(project.lock(id), () => {
    const job = project.read(id);
    requireThat(job.stage !== "superseded", "This job was replaced by " + job.replacedBy + ".");
    requireThat(!job.commit, "This job is already committed.");
    if (role) job.config.roleProviders[role] = provider;
    else {
      job.config.provider = provider;
      job.config.roleProviders = {};
    }
    validate(job.config, job.history);
    checkRequestedModels(job.config);
    if (!role || job.waiting === role) delete job.waiting;
    event(job, "provider-changed", { target: role ?? "all", selected: provider });
    project.save(job);
    return job;
  });
}
