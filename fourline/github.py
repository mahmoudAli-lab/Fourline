"""Optional, explicit GitHub operations through the user's gh login."""
from __future__ import annotations

import json
import os
import re

from . import engine, workspace
from .core import Problem, execute, git, lock
from .project import job_id


def origin(root):
    repos = []
    for mode in ([], ["--push"]):
        url = git(root, "remote", "get-url", *mode, "--all", "origin")
        match = re.fullmatch(r"(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)"
                             r"([a-zA-Z0-9-]+/[\w.-]+?)(?:\.git)?/?", url)
        if not match:
            raise Problem("Use one HTTPS or SSH origin on github.com without embedded credentials.")
        repos.append(match[1])
    if repos[0] != repos[1]:
        raise Problem("Fetch and push destinations differ. Inspect the origin remote.")
    return repos[0]


def gh(root, repo, *args):
    env = dict(os.environ, GH_PROMPT_DISABLED="1", GH_HOST="github.com")
    return execute(["gh", *args, "--repo", repo], root, env=env).stdout.strip()


def sync(project, *, issue=None, label="factory", limit=10, provider=None, reviewer=None, include=()):
    repo = origin(project.root)
    if issue is not None:
        if issue < 1:
            raise Problem("Supply a positive GitHub issue number.")
        records = [json.loads(gh(project.root, repo, "issue", "view", str(issue),
                                 "--json", "number,title,body,state"))]
    else:
        if not 1 <= limit <= 100:
            raise Problem("Choose a limit from 1 to 100.")
        records = json.loads(gh(project.root, repo, "issue", "list", "--label", label,
                                "--state", "open", "--limit", str(limit),
                                "--json", "number,title,body,state"))
    out = []
    for item in records:
        if item["state"].upper() != "OPEN":
            raise Problem(f"Issue #{item['number']} is closed.")
        name = f"gh-{int(item['number'])}"
        if (project.files(name) / "job.json").exists():
            stored = project.read(name)
            if stored.get("origin") != repo or stored.get("issue") != item["number"]:
                raise Problem(f"Job ID {name} is already in use for a different source.")
            out.append(stored)
            continue
        out.append(engine.create(project, name, item["title"] + "\n\n" + (item["body"] or ""),
                                 provider=provider, reviewer=reviewer, include=include,
                                 issue=item["number"], origin=repo))
    return out


def publish(project, name):
    with lock(project.data / (job_id(name) + ".lock")):
        job = project.read(name)
        if job["stage"] == "published":
            return job["pr"]
        if job["stage"] != "committed" or not job["baseBranch"]:
            raise Problem("A reviewed local commit and a named base branch are required.")
        root = workspace.verify(job)
        repo = origin(root)
        if job.get("origin") and repo != job["origin"]:
            raise Problem("The origin no longer matches the issue source.")
        if git(root, "rev-parse", "HEAD^{tree}") != job["verifiedTree"]:
            raise Problem("The commit does not match the reviewed tree.")
        branch = job["branch"]
        prs = json.loads(gh(root, repo, "pr", "list", "--state", "open", "--head", branch,
                            "--base", job["baseBranch"], "--json", "url,headRefOid,isCrossRepository"))
        if prs:
            local = [p for p in prs if not p["isCrossRepository"] and p["headRefOid"] == job["commit"]]
            if len(local) != 1:
                raise Problem("A different open pull request uses this branch. Inspect it on GitHub.")
            url = local[0]["url"]
        else:
            body = project.files(name) / "pull-request.md"
            if not body.is_file():
                raise Problem("Missing pull-request.md.")
            git(root, "push", "origin", f"{job['commit']}:refs/heads/{branch}")
            url = gh(root, repo, "pr", "create", "--draft", "--base", job["baseBranch"],
                     "--head", branch, "--title", f"Implement reviewed task {name}",
                     "--body-file", str(body))
        job.update(pr=url, stage="published")
        engine.event(job, "published", url=url)
        project.save(job)
        return url
