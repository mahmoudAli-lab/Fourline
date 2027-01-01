import { draftBody, requirePublicationGrant } from "./autonomy.js";
import { assertVisual } from "./visual.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { git, locked } from "./core.js";
import { create, event } from "./engine.js";
import { isObject, requireThat, reviewers, type Job, type Options } from "./model.js";
import type { Project } from "./project.js";
import {
  assertCurrent,
  issueWarning,
  fields,
  gh,
  inspectIssue,
  issueDigest,
  issueText,
  origin,
  validateIssue,
  type Issue,
} from "./issues.js";
import { checkReviewEvidence, providerFor } from "./review.js";
import { verify } from "./workspace.js";

async function importIssue(project: Project, repo: string, item: Issue, opts: Options) {
  let id = "gh-" + item.number;
  if (!existsSync(join(project.files(id), "job.json"))) {
    requireThat(item.state === "OPEN", "Issue #" + item.number + " is closed.");
    return create(project, id, issueText(item), {
      ...opts,
      issue: item.number,
      origin: repo,
      issueDigest: issueDigest(item),
    });
  }
  const seen = new Set<string>();
  for (;;) {
    requireThat(!seen.has(id), "Invalid issue revision chain.");
    seen.add(id);
    const job = await locked(project.lock(id), () => {
      const current = project.read(id);
      requireThat(
        current.origin === repo && current.issue === item.number,
        "Job " + id + " already uses a different source.",
      );
      if (current.stage !== "published" && current.stage !== "superseded")
        inspectIssue(project, current, item);
      return current;
    });
    if (!job.replacedBy) {
      if (opts.delivery)
        requireThat(
          job.delivery?.mode === opts.delivery,
          "Job " + id + " has a different delivery policy. Sync cannot change it.",
        );
      if (opts.independentReview || opts.reviewModel !== undefined)
        requireThat(
          job.config.independentReview &&
            (opts.reviewModel === undefined || opts.reviewModel === job.config.reviewModel) &&
            (!opts.reviewer || reviewers.every((role) => providerFor(job, role) === opts.reviewer)),
          "Job " +
            id +
            " has a different saved review policy. Sync cannot change an existing job's policy.",
        );
      return job;
    }
    id = job.replacedBy;
  }
}

export async function sync(project: Project, opts: Options & { label?: string; limit?: number }) {
  const repo = origin(project.root);
  const { issue, limit = 10, label = "factory" } = opts;
  requireThat(
    issue === undefined || (Number.isSafeInteger(issue) && issue > 0),
    "Supply a positive GitHub issue number.",
  );
  requireThat(
    Number.isInteger(limit) && limit > 0 && limit <= 100,
    "Choose a limit from 1 to 100.",
  );
  const records: unknown =
    issue !== undefined
      ? [JSON.parse(gh(project.root, repo, "issue", "view", String(issue), "--json", fields))]
      : JSON.parse(
          gh(
            project.root,
            repo,
            "issue",
            "list",
            "--label",
            label,
            "--state",
            "open",
            "--limit",
            String(limit),
            "--json",
            fields,
          ),
        );
  requireThat(Array.isArray(records), "GitHub returned an invalid issue list.");
  const jobs: Job[] = [];
  for (const item of records) {
    validateIssue(item, issue);
    jobs.push(await importIssue(project, repo, item, opts));
  }
  return jobs;
}

// A fresh checkout avoids discarding staged edits or reusing an approved commit.
export function refresh(project: Project, id: string, supervised = false) {
  return locked(project.lock(id), async () => {
    const job = project.read(id);
    requireThat(
      job.stage !== "published" && job.stage !== "superseded",
      "Refresh only the active, unpublished job.",
    );
    if (supervised)
      requireThat(
        job.mode === "autonomous" && job.issue && !job.commit && !job.pr,
        "--supervised requires an uncommitted autonomous GitHub issue job.",
      );
    const item = inspectIssue(project, job);
    if (supervised) requireThat(!job.issueState, issueWarning(project, job));
    else
      requireThat(
        job.issueState === "changed",
        issueWarning(project, job) || "Issue is unchanged.",
      );
    const revision = Number(/-r(\d+)$/.exec(id)?.[1] ?? 1) + 1;
    const next = "gh-" + job.issue + "-r" + revision;
    const replacement = await create(
      project,
      next,
      issueText(item),
      {
        include: job.include,
        issue: job.issue,
        origin: job.origin,
        revises: id,
        issueDigest: issueDigest(item),
      },
      job.config,
    );
    job.stage = "superseded";
    job.replacedBy = next;
    delete job.waiting;
    delete job.issueState;
    event(job, "superseded", { target: next });
    project.save(job);
    return replacement;
  });
}

interface Pull {
  url: string;
  state: string;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  isCrossRepository: boolean;
  isDraft: boolean;
}
export function publish(project: Project, id: string) {
  return locked(project.lock(id), () => {
    const job = project.read(id);
    requireThat(
      job.mode === "supervised",
      "Autonomous publication requires an approved draft job and factory --resume.",
    );
    return openDraft(project, job);
  });
}

// Read remote refs around each unattended write. GitHub does not offer a
// compare-and-create operation for drafts, so also confirm the resulting PR.
function confirmRefs(job: Job, pushed: boolean) {
  if (job.mode !== "autonomous") return;
  for (const [name, sha] of [
    [job.baseBranch, job.base],
    ...(pushed ? [[job.branch, job.commit]] : []),
  ]) {
    const ref = "refs/heads/" + name;
    requireThat(
      git(job.worktree, "ls-remote", "--refs", "origin", ref) === sha + "\t" + ref,
      "Remote branch " + name + " moved. Inspect GitHub before retrying.",
    );
  }
}

// Caller holds the job lock across the push, PR lookup and state change.
export function openDraft(project: Project, job: Job) {
  const id = job.id;
  requirePublicationGrant(project, job);
  if (job.stage === "published") return job.pr!;
  requireThat(
    job.stage === "committed" && job.commit && job.baseBranch,
    "A reviewed local commit and a named base branch are required.",
  );
  assertVisual(job);
  checkReviewEvidence(job);
  const root = verify(job),
    repo = origin(root);
  requireThat(!job.origin || repo === job.origin, "The origin no longer matches the issue source.");
  requireThat(
    git(root, "rev-parse", "HEAD^{tree}") === job.verifiedTree,
    "The commit does not match the reviewed tree.",
  );
  assertCurrent(project, job);
  const pulls: Pull[] = JSON.parse(
    gh(
      root,
      repo,
      "pr",
      "list",
      "--state",
      job.delivery ? "all" : "open",
      "--head",
      job.branch,
      "--json",
      "url,state,baseRefName,headRefName,headRefOid,isCrossRepository,isDraft",
    ),
  );
  requireThat(Array.isArray(pulls), "GitHub returned an invalid pull request list.");
  let url: string;
  if (pulls.length) {
    // A retry must respect a maintainer closing or retargeting the original PR.
    const [existing] = pulls;
    requireThat(
      pulls.length === 1 &&
        existing.state === "OPEN" &&
        existing.isCrossRepository === false &&
        existing.baseRefName === job.baseBranch &&
        existing.headRefName === job.branch &&
        existing.headRefOid === job.commit &&
        (!job.delivery || existing.isDraft === true),
      "A different or closed pull request uses this branch. Inspect it on GitHub.",
    );
    url = existing.url;
  } else {
    const body = join(project.files(id), "pull-request.md");
    requireThat(existsSync(body), "Missing pull-request.md.");
    // An interruption can leave an approved commit on GitHub without a PR.
    const ref = "refs/heads/" + job.branch;
    const remote = job.delivery ? git(root, "ls-remote", "--refs", "origin", ref) : "";
    requireThat(
      !remote || remote === job.commit + "\t" + ref,
      "The remote job branch points to a different commit. Inspect it on GitHub.",
    );
    assertCurrent(project, job);
    requirePublicationGrant(project, job);
    confirmRefs(job, false);
    if (!remote) git(root, "push", "origin", job.commit + ":" + ref);
    assertCurrent(project, job);
    requirePublicationGrant(project, job);
    confirmRefs(job, true);
    url = gh(
      root,
      repo,
      "pr",
      "create",
      "--draft",
      "--base",
      job.baseBranch,
      "--head",
      job.branch,
      "--title",
      "Implement reviewed task " + id,
      ...(job.mode === "autonomous" ? ["--body", draftBody(job)] : ["--body-file", body]),
    );
  }
  const target = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/[1-9]\d*$/.exec(url);
  requireThat(target?.[1].toLowerCase() === repo.toLowerCase(), "Cannot verify the draft PR URL.");
  if (job.mode === "autonomous") {
    const saved: unknown = JSON.parse(
      gh(
        root,
        repo,
        "pr",
        "view",
        url,
        "--json",
        "url,state,isDraft,isCrossRepository,baseRefName,baseRefOid,headRefName,headRefOid",
      ),
    );
    requireThat(
      isObject(saved) &&
        saved.url === url &&
        saved.state === "OPEN" &&
        saved.isDraft === true &&
        saved.isCrossRepository === false &&
        saved.baseRefName === job.baseBranch &&
        saved.baseRefOid === job.base &&
        saved.headRefName === job.branch &&
        saved.headRefOid === job.commit,
      "Unable to confirm the draft and reviewed commits. Inspect GitHub before retrying.",
    );
  }
  job.pr = url;
  job.stage = "published";
  if (job.delivery) job.delivery.status = "draft";
  event(job, "published", { url });
  project.save(job);
  return url;
}
