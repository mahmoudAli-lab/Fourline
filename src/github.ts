import { existsSync } from "node:fs";
import { join } from "node:path";
import { execute, git, locked } from "./core.js";
import { create, event } from "./engine.js";
import { requireThat, type Job, type Options } from "./model.js";
import type { Project } from "./project.js";
import { verify } from "./workspace.js";

function origin(root: string) {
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
function gh(root: string, repo: string, ...args: string[]) {
  return execute(["gh", ...args, "--repo", repo], root, {
    env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_HOST: "github.com" },
  }).stdout.trim();
}
interface Issue {
  number: number;
  title: string;
  state: string;
  body: string | null;
}
export async function sync(project: Project, opts: Options & { label?: string; limit?: number }) {
  const repo = origin(project.root);
  const fields = "number,title,body,state";
  const { issue, limit = 10, label = "factory" } = opts;
  requireThat(
    issue === undefined || (Number.isSafeInteger(issue) && issue > 0),
    "Supply a positive GitHub issue number.",
  );
  requireThat(Number.isInteger(limit) && limit > 0 && limit <= 100, "Choose a limit from 1 to 100.");
  const records: Issue[] =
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
  const jobs: Job[] = [];
  for (const item of records) {
    requireThat(item.state.toUpperCase() === "OPEN", "Issue #" + item.number + " is closed.");
    const id = "gh-" + item.number;
    if (existsSync(join(project.files(id), "job.json"))) {
      const job = project.read(id);
      requireThat(
        job.origin === repo && job.issue === item.number,
        "Job " + id + " already uses a different source.",
      );
      jobs.push(job);
    } else
      jobs.push(
        await create(project, id, item.title + "\n\n" + (item.body ?? ""), {
          ...opts,
          issue: item.number,
          origin: repo,
        }),
      );
  }
  return jobs;
}
interface Pull {
  url: string;
  headRefOid: string;
  isCrossRepository: boolean;
}
export function publish(project: Project, id: string) {
  return locked(project.lock(id), () => {
    const job = project.read(id);
    if (job.stage === "published") return job.pr!;
    requireThat(
      job.stage === "committed" && job.commit && job.baseBranch,
      "A reviewed local commit and a named base branch are required.",
    );
    const root = verify(job),
      repo = origin(root);
    requireThat(!job.origin || repo === job.origin, "The origin no longer matches the issue source.");
    requireThat(
      git(root, "rev-parse", "HEAD^{tree}") === job.verifiedTree,
      "The commit does not match the reviewed tree.",
    );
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
      git(root, "push", "origin", job.commit + ":refs/heads/" + job.branch);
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
    event(job, "published", { url });
    project.save(job);
    return url;
  });
}
