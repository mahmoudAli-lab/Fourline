import { requirePublicationGrant } from "./autonomy.js";
import { assertVisual } from "./visual.js";
import { setTimeout as sleep } from "node:timers/promises";
import { runChecks } from "./checks.js";
import { git, locked, message } from "./core.js";
import { event } from "./engine.js";
import { openDraft } from "./github.js";
import { assertCurrent, gh, origin } from "./issues.js";
import { isObject, requireThat, type Job } from "./model.js";
import type { Project } from "./project.js";
import { checkReviewEvidence } from "./review.js";
import { changed, matches, verify } from "./workspace.js";

const fields = [
  "url",
  "state",
  "isDraft",
  "isCrossRepository",
  "headRefName",
  "headRefOid",
  "baseRefName",
  "baseRefOid",
  "reviewDecision",
  "mergeStateStatus",
  "statusCheckRollup",
].join(",");

function inspect(job: Job) {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)$/.exec(job.pr ?? "");
  requireThat(
    match && match[1].toLowerCase() === job.origin?.toLowerCase(),
    "Cannot verify the PR repository.",
  );
  const number = match[2];
  const pr: unknown = JSON.parse(
    gh(job.worktree, job.origin!, "pr", "view", number, "--json", fields),
  );
  requireThat(
    isObject(pr) &&
      pr.url === job.pr &&
      pr.isCrossRepository === false &&
      pr.headRefName === job.branch &&
      pr.headRefOid === job.commit &&
      pr.baseRefName === job.baseBranch,
    "PR source, target or reviewed commit changed.",
  );
  if (pr.state !== "MERGED") {
    requireThat(pr.state === "OPEN" && typeof pr.isDraft === "boolean", "PR is no longer open.");
    requireThat(
      pr.baseRefOid === job.base,
      "The base branch moved. Reconcile and review the new tree before merging.",
    );
  }
  return { pr, number };
}

// Unknown states, empty rollups and pending checks never grant permission to merge.
export function ciReady(pr: Record<string, unknown>) {
  requireThat(
    pr.reviewDecision === "" || pr.reviewDecision === null || pr.reviewDecision === "APPROVED",
    "GitHub requires human review.",
  );
  const checks = pr.statusCheckRollup;
  requireThat(Array.isArray(checks), "GitHub did not report check results.");
  requireThat(
    checks.length < 100,
    "Check list may be truncated. Review the full results on GitHub.",
  );
  let pending = checks.length === 0;
  for (const check of checks) {
    requireThat(isObject(check), "Invalid check result.");
    if (check.__typename === "CheckRun") {
      if (
        ["QUEUED", "IN_PROGRESS", "WAITING", "PENDING", "REQUESTED"].includes(String(check.status))
      ) {
        pending = true;
        continue;
      }
      requireThat(
        check.status === "COMPLETED" && check.conclusion === "SUCCESS",
        "A GitHub check did not pass.",
      );
    } else {
      requireThat(
        check.__typename === "StatusContext" &&
          (check.state === "SUCCESS" || check.state === "PENDING"),
        "A commit status did not pass.",
      );
      if (check.state === "PENDING") pending = true;
    }
  }
  requireThat(
    !["DIRTY", "BEHIND", "DRAFT"].includes(String(pr.mergeStateStatus)),
    "GitHub reports a conflict, stale branch or draft.",
  );
  if (pending || pr.mergeStateStatus === "UNKNOWN") return false;
  requireThat(pr.mergeStateStatus === "CLEAN", "GitHub has not cleared this PR to merge.");
  return true;
}

function evidence(project: Project, job: Job) {
  requirePublicationGrant(project, job);
  const root = verify(job);
  requireThat(job.origin && origin(root) === job.origin, "Repository changed during delivery.");
  requireThat(
    job.commit &&
      job.baseBranch &&
      git(root, "rev-list", "--parents", "-n", "1", job.commit) === job.commit + " " + job.base &&
      git(root, "rev-parse", "HEAD^{tree}") === job.verifiedTree &&
      job.authorizedTree === job.tree &&
      job.tree === job.verifiedTree &&
      // Older CLI jobs predate the approvalSource field. Never use a scripted demo decision.
      job.history.some(
        (e) =>
          e.action === "approved-commit" &&
          e.tree === job.tree &&
          (job.mode === "autonomous"
            ? e.approvalSource === "policy" && e.policyId === job.policy?.fingerprint
            : e.approvalSource === undefined ||
              e.approvalSource === "cli" ||
              e.approvalSource === "dashboard"),
      ) &&
      job.checkSummary.length === job.config.checks.length &&
      job.checkSummary.every((c) => c.exit === 0) &&
      !job.findings.length &&
      job.reviewers.includes("review") &&
      job.reviewers.every((role) => {
        const e = job.history.findLast((item) => item.action === role);
        return (
          e?.passed &&
          e.round === job.round &&
          e.tree === job.tree &&
          job.outputs[role]?.verdict === "pass"
        );
      }),
    "Missing current approval, checks or review evidence.",
  );
  assertVisual(job);
  checkReviewEvidence(job);
  assertCurrent(project, job, true);
}

function sensitive(job: Job) {
  const sensitivePaths = [
    ...(job.config.securityGlobs ?? []),
    "*auth*",
    "*payment*",
    "*permission*",
    "*credential*",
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
  ];
  return (
    !["low", "medium"].includes(job.outputs.intake?.risk ?? "") ||
    changed(job).some((path) => matches(path, sensitivePaths))
  );
}

async function merge(project: Project, job: Job) {
  const delivery = job.delivery!;
  const repo = job.origin!;
  const deadline = Date.now() + Math.min(job.config.timeoutSeconds, 600) * 1000;
  let snapshot = inspect(job);
  if (snapshot.pr.state === "MERGED") return;
  evidence(project, job);
  requireThat(!sensitive(job), "Sensitive or high-risk work needs a human merge.");
  if (delivery.status === "draft") {
    requireThat(snapshot.pr.isDraft, "An existing ready PR needs human review.");
    gh(job.worktree, repo, "pr", "ready", snapshot.number);
    delivery.status = "checking";
    event(job, "pr-ready", { url: job.pr, revision: job.commit });
    project.save(job);
    snapshot = inspect(job);
  }
  while (true) {
    if (snapshot.pr.state === "MERGED") return;
    requireThat(snapshot.pr.isDraft === false, "The PR returned to draft.");
    if (ciReady(snapshot.pr)) break;
    if (Date.now() + 5000 > deadline) {
      delivery.reason = "Waiting for green GitHub checks. Resume with fourline run " + job.id + ".";
      event(job, "merge-waiting", { url: job.pr });
      return;
    }
    await sleep(5000);
    snapshot = inspect(job);
  }

  // Re-run the approved checks on the actual commit. Keep the original run for comparison.
  evidence(project, job);
  const candidate = structuredClone(job);
  const failures = runChecks(project, candidate, true);
  event(job, "premerge-checks", {
    passed: failures.length === 0,
    tree: job.tree,
    commands: candidate.checkSummary,
  });
  project.save(job);
  requireThat(!failures.length, "Local pre-merge checks failed. Inspect the premerge log.");
  const { pr, number } = inspect(job);
  if (pr.state === "MERGED") return;
  requireThat(pr.isDraft === false && ciReady(pr), "Remote checks changed before merge.");
  evidence(project, job);
  // Use GitHub's head precondition and normal branch protections.
  gh(job.worktree, repo, "pr", "merge", number, "--squash", "--match-head-commit", job.commit!);
  requireThat(
    inspect(job).pr.state === "MERGED",
    "Merge not confirmed. Inspect GitHub before retrying.",
  );
}

// Only explicit per-job CLI options arm delivery. Never resume a stopped merge from a bulk run.
export async function deliver(project: Project, previous: Job): Promise<Job> {
  if (!previous.delivery || !["committed", "published"].includes(previous.stage)) return previous;
  return locked(project.lock(previous.id), async () => {
    const job = project.read(previous.id);
    const delivery = job.delivery;
    if (
      !delivery ||
      ["needs-human", "merged"].includes(delivery.status) ||
      (delivery.mode === "draft" && job.pr)
    )
      return job;
    if (job.stage === "committed") {
      evidence(project, job);
      const ref = "refs/heads/" + job.baseBranch;
      requireThat(
        git(job.worktree, "ls-remote", "--refs", "origin", ref) === job.base + "\t" + ref,
        "Remote base differs from the job base. Review the branch before publishing.",
      );
      openDraft(project, job);
    }
    if (delivery.mode !== "merge") return job;
    requireThat(job.stage === "published" && job.pr, "Expected a published pull request.");
    try {
      delete delivery.reason;
      requireThat(origin(job.worktree) === job.origin, "Repository changed during delivery.");
      await merge(project, job);
      if (!delivery.reason) {
        delivery.status = "merged";
        event(job, "merged", { url: job.pr, revision: job.commit });
      }
    } catch (error) {
      delivery.status = "needs-human";
      delivery.reason = message(error);
      event(job, "merge-stopped", { url: job.pr });
    }
    project.save(job);
    return job;
  });
}
