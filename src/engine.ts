import { attachGrant, checkGrant, draftBody } from "./autonomy.js";
import { assertVisual } from "./visual.js";
import { checkBudget } from "./usage.js";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { atomic, duration, git, locked, message, now, read, stat } from "./core.js";
import {
  member,
  pendingApproval,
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
import { assertCurrent, origin } from "./issues.js";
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
      mode: opts.autonomous ? "autonomous" : "supervised",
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
      origin: opts.origin ?? (opts.delivery ? origin(project.root) : undefined),
      delivery: opts.delivery ? { mode: opts.delivery, status: "pending" } : undefined,
      outputs: {},
      history: [],
      feedback: [],
      findings: [],
      checkSummary: [],
      reviewers: [],
    };
    if (opts.autonomous) attachGrant(project, job);
    if (job.delivery) requireThat(job.baseBranch, "Automatic delivery needs a named base branch.");
    const root = addTree(project, job);
    try {
      let size = 0;
      for (const file of job.include) {
        size += source(root, file).length;
        requireThat(size <= 120000, "Selected source exceeds 120,000 characters.");
      }
    } catch (e) {
      git(project.root, "worktree", "remove", root);
      git(project.root, "branch", "-D", job.branch);
      throw e;
    }
    event(job, "created", {
      policyId: job.policy?.fingerprint,
      revision: base,
      issueDigest: job.issueDigest,
      target: job.revises,
    });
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
  }
}

// A verdict belongs to a single candidate. A retry can reuse a successful peer
// from that candidate, never a result from a previous round or a different tree.
function outstanding(job: Job) {
  return job.reviewers.filter((role) => {
    const e = job.history.findLast((entry) => entry.action === role);
    return !job.outputs[role]?.verdict || e?.round !== job.round || e.tree !== job.tree;
  });
}
function finishPanel(job: Job) {
  const [next] = outstanding(job);
  if (next) {
    job.stage = next;
    return;
  }
  for (const role of job.reviewers) {
    const doc = job.outputs[role]!;
    if (doc.verdict === "changes") job.findings.push(role + ": " + doc.summary);
  }
  if (job.findings.length) failRound(job);
  else job.stage = "approve-commit";
}

async function runRoles(
  project: Project,
  job: Job,
  current: Role,
  response?: string,
  fixture?: Invoke,
) {
  const folder = project.files(job.id),
    file = join(folder, "prompt.md"),
    reviewing = member(reviewers, current);
  let batch: Role[] = [current];
  if (reviewing && response === undefined) {
    const automatic = outstanding(job).filter((r) => fixture || providerFor(job, r) !== "manual");
    // A hard spending limit must be checked between individual calls. A price
    // table alone imposes no limit. Manual replies keep their single prompt.
    const { maxTokens, maxUsd } = job.config.usage ?? {};
    if (automatic.length) batch = maxTokens || maxUsd ? automatic.slice(0, 1) : automatic;
  }

  // Prepare all prompts before dispatch. No reviewer sees a peer's verdict.
  const calls = batch.map((role) => {
    const provider = providerFor(job, role);
    const input = prompt(job, role);
    if (!fixture && provider !== "manual") {
      const model =
        provider === "openai" || provider === "anthropic"
          ? apiSettings(provider, reviewing ? job.config.reviewModel : undefined).model
          : undefined;
      checkBudget(job, provider, model);
    }
    const attempt: LogEvent = {
      action: "provider-attempt",
      target: role,
      at: now(),
      round: job.round,
      provider: fixture ? "demo" : provider,
    };
    return { role, provider, input, attempt };
  });
  const first = calls[0];
  if (response !== undefined) {
    requireThat(
      job.waiting === current && first.provider === "manual" && stat(file)?.isFile(),
      "There is no pending manual prompt for this role.",
    );
    requireThat(read(file) === first.input, "The prompt changed. Run the job again to refresh it.");
  } else {
    atomic(file, first.input);
    if (!fixture && first.provider === "manual") {
      job.waiting = current;
      project.save(job);
      return false;
    }
  }

  const offset = job.history.length;
  for (const { role, input, attempt } of calls) {
    if (reviewing) atomic(join(folder, "prompt-" + role + ".md"), input);
    job.history.push(attempt);
  }
  // Write an attempt before dispatching every potentially billable operation.
  if (!fixture && response === undefined) project.save(job);
  const results = await Promise.allSettled(
    calls.map(async ({ role, input, attempt }) => {
      if (response !== undefined) return response;
      const start = performance.now();
      const result = await (fixture ?? invoke)(job, role, input);
      Object.assign(attempt, result.usage, { seconds: duration(start) });
      if (result.error) throw new Error(result.error);
      return result.raw;
    }),
  );
  if (!fixture && response === undefined) project.save(job);
  verify(job);

  // The job lock has one writer. Apply replies in routing order even when their
  // processes finish in another order. Retain the cost of invalid responses.
  const errors: string[] = [];
  for (const [index, result] of results.entries()) {
    const { role, attempt } = calls[index];
    let reply: ReturnType<typeof parse>;
    try {
      if (result.status === "rejected") throw result.reason;
      checkIdentity(job, role, attempt.provider!, attempt.model);
      reply = parse(role, result.value);
    } catch (error) {
      if (!reviewing || response !== undefined) throw error;
      errors.push(role + ": " + message(error));
      continue;
    }
    const { edits, ...doc } = reply;
    checkGrant(project, job, edits);
    if (!reviewing) advance(project, job, role, doc, edits);
    // A storage error must stop the job before the commit gate can be saved.
    atomic(
      join(folder, String(offset + index + 1).padStart(3, "0") + "-" + role + ".md"),
      doc.summary + "\n",
    );
    job.outputs[role] = doc;
    delete job.waiting;
    attempt.action = role;
    attempt.at = now();
    attempt.tree = job.tree;
    delete attempt.target;
    if (doc.verdict !== undefined) attempt.passed = doc.verdict === "pass";
  }
  if (reviewing) finishPanel(job);
  if (job.stage === "approve-commit")
    atomic(
      join(folder, "pull-request.md"),
      job.mode === "autonomous" ? draftBody(job) : report(job),
    );
  project.save(job);
  if (errors.length) throw new Error(errors.join("\n"));
  return true;
}
function gate(project: Project, job: Job) {
  try {
    job.findings = runChecks(project, job);
  } catch (error) {
    if (!job.config.execution) throw error;
    // A daemon failure is not a failing test. An explicit resume can retry
    // this approved tree after revalidating the grant and Docker image.
    job.stage = job.mode === "autonomous" ? "checks" : "blocked";
    job.lastLog = join(project.files(job.id), "checks-" + job.round + ".log");
    atomic(job.lastLog, message(error) + "\n");
    job.findings = [
      "Docker verification stopped. Inspect the check log, fix the environment and use fourline " +
        (job.mode === "autonomous" ? "factory --resume " : "recheck ") +
        job.id +
        ".",
    ];
    event(job, "checks", { passed: false, tree: job.tree, commands: job.checkSummary });
    project.save(job);
    if (job.mode === "autonomous") throw new Error(job.findings[0]);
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
    for (const role of reviewers) delete job.outputs[role];
    job.reviewers = ["review"];
    if (intake.risk !== "low" || touched.some((n) => matches(n, job.config.securityGlobs)))
      job.reviewers.push("security");
    if (
      job.config.visual ||
      intake.area !== "backend" ||
      touched.some((n) =>
        /\.(tsx|jsx|vue|html?|svelte|razor|cshtml|css|scss|less|astro|xaml)$/i.test(n),
      )
    )
      job.reviewers.push("accessibility", "ui", "ux");
    job.stage = "review";
    job.verifiedTree = job.tree;
  }
  project.save(job);
}
function approve(
  project: Project,
  job: Job,
  step: string,
  approvalSource: NonNullable<LogEvent["approvalSource"]>,
) {
  requireThat(pendingApproval(job) === step, "Cannot approve " + step + " from " + job.stage + ".");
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
    assertVisual(job);
    checkReviewEvidence(job);
    if (job.delivery)
      requireThat(origin(root) === job.origin, "The origin changed since delivery was requested.");
    git(root, "commit", "-m", "Implement reviewed task " + job.id);
    job.commit = git(root, "rev-parse", "HEAD");
    job.stage = "committed";
    if (git(root, "rev-parse", "HEAD^{tree}") !== job.tree) {
      job.stage = "blocked";
      job.findings = ["A commit hook changed the approved tree. Inspect the local commit."];
    }
  }
  event(job, "approved-" + step, {
    approvalSource,
    policyId: job.policy?.fingerprint,
    round: job.round,
    tree: job.tree,
    issueDigest: job.issueDigest,
  });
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
    expectedUpdate?: string;
    approvalSource?: "cli" | "dashboard";
    guard?: (current: Job) => void;
    autonomous?: boolean;
    step?: string;
    note?: string;
    recheck?: boolean;
    response?: string;
    fixture?: Invoke;
  } = {},
) {
  return locked(project.lock(id), async () => {
    const job = project.read(id);
    requireThat(
      opts.expectedUpdate === undefined || job.updated === opts.expectedUpdate,
      "The job changed before it could start. Inspect fourline show " + id + " and retry.",
    );
    requireThat(
      job.mode !== "autonomous" ||
        (opts.autonomous &&
          opts.step === undefined &&
          opts.note === undefined &&
          !opts.response &&
          !opts.fixture &&
          !opts.recheck),
      "Use fourline factory --resume " + id + " to continue an authorized job.",
    );
    opts.guard?.(job);
    // Stopped autonomous jobs don't enter the role loop. Check the grant
    // on resume as well, so revocations and stale policies are visible.
    if (job.mode === "autonomous" && ["needs-info", "blocked", "declined"].includes(job.stage))
      checkGrant(project, job);
    assertCurrent(project, job);
    checkRequestedModels(job.config);
    if (opts.step !== undefined)
      approve(project, job, opts.step, opts.fixture ? "demo" : (opts.approvalSource ?? "cli"));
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
    while (
      job.stage === "checks" ||
      member(roles, job.stage) ||
      (job.mode === "autonomous" && pendingApproval(job))
    ) {
      checkGrant(project, job);
      const step = pendingApproval(job);
      if (step && job.mode === "autonomous") {
        approve(project, job, step, "policy");
        continue;
      }
      verify(job);
      if (job.stage === "checks") gate(project, job);
      else if (
        !member(roles, job.stage) ||
        !(await runRoles(project, job, job.stage, response, opts.fixture))
      )
        break;
      response = undefined;
    }
    return job;
  });
}
export function switchProvider(project: Project, id: string, provider: Provider, role?: Role) {
  return locked(project.lock(id), () => {
    const job = project.read(id);
    requireThat(job.mode === "supervised", "Autonomous jobs cannot switch providers.");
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
