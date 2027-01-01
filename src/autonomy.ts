import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { atomic, clean, git, json, locked, read, stat } from "./core.js";
import { inspectImage } from "./isolation.js";
import { assertCurrent, fields, gh, issueText, origin, validateIssue } from "./issues.js";
import { isObject, requireThat, type Config, type Job } from "./model.js";
import { jobId, type Project } from "./project.js";
import { budgetStatus } from "./usage.js";
import { allowed, changed, matches, safePath } from "./workspace.js";

// The grant lives in Git's private data, never in the checked-out project.
// The fingerprint confirms a preview, not the identity of the local operator.
export interface Grant {
  fingerprint: string;
  files: string[];
  image: string;
}
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const location = (project: Project, id: string) =>
  join(project.data, "grants", jobId(id) + ".json");

const sensitivePaths = [
  "*auth*",
  "*permission*",
  "*credential*",
  "*secret*",
  "*token*",
  "*payment*",
  "*migration*",
  "*deploy*",
  "*infra/*",
  "*package.json",
  "*requirements*.txt",
  "*.csproj",
  "*.lock",
  "*lock.json",
  "*lock.yaml",
  "*go.mod",
  "*pom.xml",
  "*Cargo.toml",
  "*Dockerfile*",
  "*Makefile*",
  "*build.gradle*",
  "*pyproject.toml",
  "*.sh",
  "*.ps1",
  "*.cmd",
];
export const sensitivePath = (cfg: Config, path: string) =>
  matches(path, [...sensitivePaths, ...(cfg.securityGlobs ?? [])]);

function routes(config: Config) {
  requireThat(
    config.execution && !config.visual,
    "Autonomous jobs require Docker checks without host browser commands.",
  );
  requireThat(
    config.usage?.maxTokens || config.usage?.maxUsd,
    "Set a token or USD limit before authorizing a job.",
  );
  requireThat(
    !config.shareFailureOutput,
    "Disable shareFailureOutput before authorizing an autonomous job.",
  );
  const providers = [...new Set([config.provider, ...Object.values(config.roleProviders)])];
  return providers.map((provider) => {
    requireThat(
      provider === "openai" || provider === "anthropic",
      "Autonomous jobs use direct OpenAI or Anthropic APIs only. Choose supervised for other providers.",
    );
    const model = process.env[provider.toUpperCase() + "_MODEL"];
    requireThat(model?.trim(), "Set " + provider.toUpperCase() + "_MODEL before approval.");
    return { provider, model };
  });
}
type Target = Pick<Job, "id" | "request" | "base" | "baseBranch" | "origin" | "issue" | "config">;
function describe(target: Target, files: string[], image: string, draft: boolean) {
  const { id, request, base, baseBranch, origin, issue, config } = target;
  requireThat(
    baseBranch && (!draft || (origin && issue)),
    "Use a named branch. Only an issue job can publish an autonomous draft.",
  );
  requireThat(
    Array.isArray(files) &&
      files.length > 0 &&
      files.length <= 24 &&
      files.every((f) => allowed(f, config.protected) && !sensitivePath(config, f)),
    "Allow 1–24 exact, non-sensitive file paths with --allow.",
  );
  return {
    version: 1,
    id,
    revision: digest(request),
    base,
    baseBranch,
    origin,
    issue,
    delivery: draft ? "draft" : "local",
    files,
    models: routes(config),
    projectContext: config.context,
    protected: config.protected,
    protectExisting: config.protectExisting,
    checks: config.checks,
    image,
    isolation: config.execution,
    limits: config.usage,
    maxRepairs: config.maxRepairs,
    reviewer: config.reviewModel,
    independentReview: !!config.independentReview,
    roleProviders: config.roleProviders,
    provider: config.provider,
    shareFailureOutput: !!config.shareFailureOutput,
    configuration: digest(json(config)),
  };
}

export async function authorize(
  project: Project,
  input: {
    task?: string;
    issue?: string;
    id?: string;
    allow?: string[];
    draft?: boolean;
    confirm?: string;
    revoke?: string;
  },
) {
  if (input.revoke !== undefined) {
    requireThat(
      !input.task && !input.issue && !input.id && !input.allow && !input.confirm && !input.draft,
      "Use authorize --revoke ID alone.",
    );
    rmSync(location(project, input.revoke), { force: true });
    console.log("Revoked autonomous permission for " + input.revoke + ".");
    return;
  }
  let request: string, id: string, repo: string | undefined, issue: number | undefined;
  if (input.issue !== undefined) {
    issue = Number(input.issue);
    requireThat(
      !input.id &&
        input.task === undefined &&
        /^[1-9]\d*$/.test(input.issue) &&
        Number.isSafeInteger(issue),
      "Use --issue NUMBER by itself, or a local task with --id.",
    );
    id = "gh-" + issue;
    repo = origin(project.root);
    const item: unknown = JSON.parse(
      gh(project.root, repo, "issue", "view", String(issue), "--json", fields),
    );
    validateIssue(item, issue);
    requireThat(item.state === "OPEN", "Only an open issue can be authorized.");
    request = issueText(item);
  } else {
    requireThat(
      input.task?.trim() && input.id && !/^gh-\d+(-r\d+)?$/.test(input.id) && !input.draft,
      "A local autonomous task needs a task, a local --id and no delivery flags.",
    );
    id = jobId(input.id);
    request = input.task!.trim();
  }
  const config = project.snapshot();
  routes(config);
  const files = [...new Set(input.allow)].sort();
  const image = inspectImage(project.root, config.execution!);
  const preview = describe(
    {
      id,
      request,
      base: git(project.root, "rev-parse", "HEAD"),
      baseBranch: git(project.root, "branch", "--show-current"),
      origin: repo,
      issue,
      config,
    },
    files,
    image,
    !!input.draft,
  );
  for (const f of files) safePath(project.root, f, config.protected);
  const fingerprint = digest(json(preview));
  if (input.confirm === undefined) {
    console.log(clean(json({ request, ...preview, fingerprint })));
    console.log(
      "Review the task, project context, allowed source files, provider charges, checks and delivery.",
    );
    console.log(
      "Git hooks and filters run on the host. Only authorize a trusted checkout where they cannot execute proposed code.",
    );
    console.log("To authorize this exact request, repeat with --confirm " + fingerprint);
    return;
  }
  requireThat(input.confirm === fingerprint, "Approval preview changed. Inspect a fresh preview.");
  await locked(project.lock(id), () => {
    const saved = join(project.files(id), "job.json");
    if (stat(saved)) {
      const job = project.read(id);
      requireThat(
        job.policy?.fingerprint === fingerprint && job.stage !== "published",
        "Existing jobs cannot gain a different policy. Start a new job.",
      );
    }
    atomic(location(project, id), json({ fingerprint, files, image }));
  });
  console.log(
    "Authorized " +
      id +
      " for " +
      preview.delivery +
      " delivery. Start it with factory --mode autonomous.",
  );
}

function grant(project: Project, id: string): Grant {
  const path = location(project, id);
  requireThat(
    stat(path)?.isFile(),
    "No active approval for " + id + ". Run fourline authorize or use supervised mode.",
  );
  const data: unknown = JSON.parse(read(path));
  requireThat(
    isObject(data) &&
      Array.isArray(data.files) &&
      typeof data.image === "string" &&
      typeof data.fingerprint === "string",
    "Invalid operator policy.",
  );
  return { files: data.files, image: data.image, fingerprint: data.fingerprint };
}

export function attachGrant(project: Project, job: Job) {
  const policy = grant(project, job.id);
  job.policy = policy;
  job.include = policy.files.filter(
    (path) => !!git(project.root, "--literal-pathspecs", "ls-tree", "-z", job.base, "--", path),
  );
  checkGrant(project, job);
}

export function checkGrant(project: Project, job: Job, edits?: unknown[]) {
  if (job.mode !== "autonomous") return;
  const live = grant(project, job.id);
  requireThat(
    job.policy &&
      json(live) === json(job.policy) &&
      !job.feedback.length &&
      !job.ci &&
      job.delivery?.mode !== "merge" &&
      job.include.every((file) => live.files.includes(file)) &&
      (!job.issue ||
        (job.origin === origin(project.root) && digest(job.request) === job.issueDigest)) &&
      digest(json(describe(job, live.files, live.image, !!job.delivery))) === live.fingerprint &&
      json(project.snapshot()) === json(job.config),
    "Autonomous authorization no longer matches this request, route, base, configuration or delivery.",
  );
  requireThat(
    !job.outputs.intake || job.outputs.intake.risk === "low",
    "Only low-risk work can advance automatically. Start a supervised job for this task.",
  );
  requireThat(job.round <= job.config.maxRepairs + 1, "Autonomous repair limit reached.");
  const reason = budgetStatus(job).reason;
  requireThat(!reason, (reason ?? "Budget unavailable") + ". Autonomous job paused.");
  if (edits)
    for (const edit of edits)
      requireThat(
        isObject(edit) && typeof edit.path === "string" && live.files.includes(edit.path),
        "Proposed edit falls outside the approved files. No edits from this response applied.",
      );
  if (job.touched?.length || job.commit)
    requireThat(
      changed(job).every((file) => live.files.includes(file)),
      "Patch exceeds approved files.",
    );
  if (job.issue) assertCurrent(project, job, true);
}

export function requirePublicationGrant(project: Project, job: Job) {
  if (job.mode !== "autonomous") return;
  checkGrant(project, job);
  requireThat(
    job.issue &&
      job.delivery?.mode === "draft" &&
      job.policy &&
      job.commit &&
      ["story", "plan", "checks", "commit"].every((step) =>
        job.history.some(
          (e) =>
            e.action === "approved-" + step &&
            e.approvalSource === "policy" &&
            e.policyId === job.policy!.fingerprint &&
            (step === "story" || step === "plan" || e.tree === job.tree),
        ),
      ),
    "A draft needs current policy approvals for the reviewed commit.",
  );
}

// No model text, mentions, private paths or command arguments in unattended drafts.
export function draftBody(job: Job) {
  return (
    [
      "Fourline prepared a low-risk change for #" + job.issue + ".",
      "",
      "All " + job.checkSummary.length + " isolated checks passed on tree `" + job.tree + "`.",
      "Review roles passed: " + job.reviewers.join(", ") + ".",
      "",
      "A local operator policy authorized this draft. Review the diff and GitHub checks before merging.",
    ].join("\n") + "\n"
  );
}
