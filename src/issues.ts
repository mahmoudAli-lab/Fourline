import { createHash } from "node:crypto";
import { join } from "node:path";
import { atomic, execute, git, now } from "./core.js";
import { isObject, requireThat, type Job } from "./model.js";
import type { Project } from "./project.js";

export function origin(root: string) {
  const [fetch, push] = [[], ["--push"]].map((args) => {
    const url = git(root, "remote", "get-url", ...args, "--all", "origin");
    const match =
      /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-zA-Z0-9-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(
        url,
      );
    requireThat(match, "Use one HTTPS or SSH origin on github.com without embedded credentials.");
    return match[1];
  });
  requireThat(fetch === push, "Fetch and push destinations differ. Inspect the origin remote.");
  return fetch;
}
export function gh(root: string, repo: string, ...args: string[]) {
  return execute(["gh", ...args, "--repo", repo], root, {
    env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_HOST: "github.com" },
  }).stdout.trim();
}
export interface Issue {
  number: number;
  title: string;
  state: string;
  body: string | null;
}
export const fields = "number,title,body,state";
export function validateIssue(value: unknown, expected?: number): asserts value is Issue {
  requireThat(
    isObject(value) &&
      typeof value.number === "number" &&
      Number.isSafeInteger(value.number) &&
      value.number > 0 &&
      (expected === undefined || value.number === expected) &&
      typeof value.title === "string" &&
      value.title.trim() &&
      !/[\r\n]/.test(value.title) &&
      (typeof value.body === "string" || value.body === null) &&
      (value.state === "OPEN" || value.state === "CLOSED"),
    "GitHub returned an invalid or mismatched issue. Check the repository and retry.",
  );
}
export const issueText = (issue: Issue) => issue.title + "\n\n" + (issue.body ?? "");
// Scope the comparison to requirements. Comments, labels and timestamps are unrelated.
export const issueDigest = (issue: Issue) =>
  createHash("sha256").update(issueText(issue)).digest("hex");

function difference(saved: string, current: string) {
  const a = saved.split("\n"),
    b = current.split("\n");
  let start = 0,
    end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  // Quote lines so control characters and trailing whitespace are visible.
  return [
    "--- Saved request",
    "+++ Current GitHub issue",
    "@@ From line " + (start + 1) + " @@",
    ...a.slice(start, a.length - end).map((line) => "- " + JSON.stringify(line)),
    ...b.slice(start, b.length - end).map((line) => "+ " + JSON.stringify(line)),
    "",
  ].join("\n");
}

function state(project: Project, job: Job, next: Job["issueState"]) {
  if (next === job.issueState) return;
  job.issueState = next;
  job.history.push({ at: now(), action: "issue-" + (next ?? "restored") });
  project.save(job);
}

export function inspectIssue(project: Project, job: Job, listed?: Issue) {
  requireThat(job.origin && job.issue, "This job is not linked to a GitHub issue.");
  let item: Issue;
  try {
    requireThat(
      origin(project.root) === job.origin,
      "The origin no longer matches the issue source.",
    );
    item =
      listed ??
      JSON.parse(
        gh(project.root, job.origin, "issue", "view", String(job.issue), "--json", fields),
      );
    validateIssue(item, job.issue);
  } catch (error) {
    state(project, job, "unavailable");
    throw error;
  }
  if (item.state === "CLOSED") {
    state(project, job, "closed");
  } else {
    const current = issueText(item);
    // v0.4 jobs saved only the trimmed request. Never adopt an edited issue as their baseline.
    const matches = job.issueDigest
      ? job.issueDigest === issueDigest(item) && current === job.request
      : current.trim() === job.request;
    if (!matches) {
      atomic(join(project.files(job.id), "issue.diff"), difference(job.request, current));
      state(project, job, "changed");
    } else state(project, job, undefined);
  }
  return item;
}

export function issueWarning(project: Project, job: Job) {
  if (job.stage === "superseded") return "This job was replaced by " + job.replacedBy + ".";
  if (job.issueState === "changed")
    return (
      "Issue #" +
      job.issue +
      " changed. Inspect " +
      join(project.files(job.id), "issue.diff") +
      " before starting a new revision with fourline refresh " +
      job.id +
      "."
    );
  if (job.issueState === "closed") return "Issue #" + job.issue + " is closed. Work is paused.";
  if (job.issueState === "unavailable")
    return "Cannot verify issue #" + job.issue + ". Check GitHub access and retry.";
  return "";
}

export function assertCurrent(project: Project, job: Job, beforeMerge = false) {
  let source = job;
  const seen = new Set<string>();
  while (source.ci?.parent && (beforeMerge || job.stage !== "published")) {
    requireThat(!seen.has(source.id), "Invalid CI repair chain.");
    seen.add(source.id);
    const parent = project.read(source.ci.parent);
    requireThat(
      parent.commit === source.base &&
        parent.branch === source.baseBranch &&
        git(project.root, "rev-parse", "--verify", "refs/heads/" + parent.branch) === source.base,
      "The CI source branch changed. Inspect the new revision first.",
    );
    source = parent;
    if (parent.issue && parent.origin) {
      requireThat(origin(project.root) === parent.origin, "The source repository changed.");
      const live: unknown = JSON.parse(
        gh(project.root, parent.origin, "issue", "view", String(parent.issue), "--json", fields),
      );
      validateIssue(live, parent.issue);
      requireThat(
        live.state === "OPEN" &&
          (parent.issueDigest
            ? issueDigest(live) === parent.issueDigest
            : issueText(live).trim() === parent.request),
        "The original GitHub issue changed or closed. Reassess the CI repair.",
      );
    }
  }
  if (job.stage === "superseded") throw new Error(issueWarning(project, job));
  if (job.issue == null || (!beforeMerge && job.stage === "published")) return;
  inspectIssue(project, job);
  requireThat(!job.issueState, issueWarning(project, job));
}
