import { existsSync } from "node:fs";
import { join } from "node:path";
import { git, locked } from "./core.js";
import { create, event } from "./engine.js";
import { requireThat, reviewers, type Job, type Options } from "./model.js";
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
  requireThat(Number.isInteger(limit) && limit > 0 && limit <= 100, "Choose a limit from 1 to 100.");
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
export function refresh(project: Project, id: string) {
  return locked(project.lock(id), async () => {
    const job = project.read(id);
    requireThat(
      job.stage !== "published" && job.stage !== "superseded",
      "Refresh only the active, unpublished job.",
    );
    const item = inspectIssue(project, job);
    requireThat(job.issueState === "changed", issueWarning(project, job) || "Issue is unchanged.");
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
  headRefOid: string;
  isCrossRepository: boolean;
}
export function publish(project: Project, id: string) {
  return locked(project.lock(id), () => openDraft(project, project.read(id)));
}

// Caller holds the job lock across the push, PR lookup and state change.
export function openDraft(project: Project, job: Job) {
  const id = job.id;
  if (job.stage === "published") return job.pr!;
  requireThat(
    job.stage === "committed" && job.commit && job.baseBranch,
    "A reviewed local commit and a named base branch are required.",
  );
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
      "open",
      "--head",
      job.branch,
      "--base",
      job.baseBranch,
      "--json",
      "url,headRefOid,isCrossRepository",
    ),
  );
  let url: string;
  if (pulls.length) {
    const matching = pulls.filter((pr) => !pr.isCrossRepository && pr.headRefOid === job.commit);
    requireThat(
      matching.length === 1,
      "A different open pull request uses this branch. Inspect it on GitHub.",
    );
    url = matching[0].url;
  } else {
    const body = join(project.files(id), "pull-request.md");
    requireThat(existsSync(body), "Missing pull-request.md.");
    assertCurrent(project, job);
    git(root, "push", "origin", job.commit + ":refs/heads/" + job.branch);
    assertCurrent(project, job);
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
      "--body-file",
      body,
    );
  }
  job.pr = url;
  job.stage = "published";
  if (job.delivery) job.delivery.status = "draft";
  event(job, "published", { url });
  project.save(job);
  return url;
}
