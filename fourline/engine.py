"""Durable job transitions. Providers supply proposals, never state transitions."""
from __future__ import annotations

import time
from pathlib import Path

from . import checks, providers, workspace
from .core import Problem, atomic, dump, git, lock, now
from .project import ROLES, job_id, validate

HUMAN = {"approve-story": "story", "approve-plan": "plan",
         "approve-checks": "checks", "approve-commit": "commit"}


def event(job, action, **details):
    job["history"].append({"at": now(), "action": action, **details})


def create(project, name, request, *, include=(), provider=None, reviewer=None,
           issue=None, origin=None):
    name = job_id(name)
    if not request.strip() or len(request) > 16000:
        raise Problem("Supply a nonempty task up to 16,000 characters.")
    cfg = project.snapshot(provider, reviewer)
    with lock(project.data / "create.lock"):
        folder = project.files(name)
        if folder.exists():
            raise Problem(f"Job {name} exists. Choose another ID or resume it.")
        try:
            base = git(project.root, "rev-parse", "--verify", "HEAD")
        except Problem as exc:
            raise Problem("Commit your project’s first revision before creating a job.") from exc
        names = list(dict.fromkeys(include))
        for file in names:
            workspace.safe_path(project.root, file)
            git(project.root, "--literal-pathspecs", "ls-files", "--error-unmatch", "--", file)
        job = {"version": 1, "id": name, "request": request.strip(), "include": names,
               "base": base, "baseBranch": git(project.root, "branch", "--show-current"),
               "tree": git(project.root, "rev-parse", base + "^{tree}"),
               "worktree": str(project.trees / name), "branch": f"fourline/{name}",
               "stage": "intake", "round": 1, "created": now(), "config": cfg,
               "issue": issue, "origin": origin, "outputs": {}, "history": [],
               "feedback": [], "findings": [], "checkSummary": [], "reviewers": []}
        # A detached HEAD is valid for local work, but needs a named base to open a PR.
        root = workspace.add_tree(project, job)
        try:
            if sum(len(workspace.source(root, f)) for f in names) > 120_000:
                raise Problem("Selected source exceeds 120,000 characters.")
        except Exception:
            git(project.root, "worktree", "remove", str(root))
            git(project.root, "branch", "-D", job["branch"])
            raise
        event(job, "created", revision=base)
        folder.mkdir(parents=True, mode=0o700)
        atomic(folder / "request.md", job["request"] + "\n")
        project.save(job)
        return job


def fail_round(job):
    if job["round"] <= job["config"]["maxRepairs"]:
        job["round"] += 1
        job["stage"] = "repair"
    else:
        job["stage"] = "blocked"


def ready_for_checks(project, job):
    paths = workspace.changed(job)
    job["touched"] = paths
    if not paths:
        job["stage"] = "blocked"
        job["findings"] = ["No changes proposed. Review the selected context and task."]
        return
    atomic(project.files(job["id"]) / "changes.patch", workspace.patch(job, binary=True))
    job["stage"] = "approve-checks"


def advance(project, job, role, data):
    if role == "intake":
        job["stage"] = {"accept": "story", "clarify": "needs-info",
                        "decline": "declined"}[data["decision"]]
    elif role in ("story", "plan"):
        job["stage"] = "approve-" + role
    elif role in providers.WRITERS:
        previous_tree = job["tree"]
        workspace.apply(job, data["edits"])
        job["touched"] = workspace.changed(job)
        area = job["outputs"]["intake"]["area"]
        if role == "backend" and area == "fullstack":
            job["stage"] = "frontend"
        elif role in ("backend", "frontend"):
            job["stage"] = "tests"
        elif role == "repair" and previous_tree == job["tree"]:
            job["stage"] = "blocked"
            job["findings"].append(data["summary"])
        else:
            ready_for_checks(project, job)
    elif role in providers.REVIEWERS:
        if data["verdict"] == "changes":
            job["findings"].append(f"{role}: {data['summary']}")
        i = job["reviewers"].index(role) + 1
        if i < len(job["reviewers"]):
            job["stage"] = job["reviewers"][i]
        elif job["findings"]:
            fail_round(job)
        else:
            job["stage"] = "approve-commit"
    else:
        raise Problem(f"Unknown role {role}.")


def run_role(project, job, role, response, invoke):
    folder = project.files(job["id"])
    provider = providers.provider_for(job, role)
    prompt_file = folder / "prompt.md"
    message = providers.prompt(job, role)
    if response is not None:
        if job.get("waiting") != role or not prompt_file.exists():
            raise Problem("There is no pending manual prompt for this role.")
        if prompt_file.read_text(encoding="utf-8") != message:
            raise Problem("The prompt changed. Run the job again to refresh it.")
        raw, usage, provider = response, {}, "manual"
    else:
        atomic(prompt_file, message)
        if provider == "manual" and invoke is None:
            job["waiting"] = role
            project.save(job)
            return False
        start = time.monotonic()
        raw, usage = (invoke or providers.invoke)(job, role, message)
        usage["seconds"] = round(time.monotonic() - start, 2)
        if invoke is not None:
            provider = "demo"
    workspace.verify(job)
    data = providers.parse(role, raw)
    advance(project, job, role, data)
    job.pop("waiting", None)
    doc = {k: v for k, v in data.items() if k != "edits"}
    job["outputs"][role] = doc
    event(job, role, provider=provider, **usage)
    number = len(job["history"])
    atomic(folder / f"{number:03d}-{role}.md", data["summary"] + "\n")
    if job["stage"] == "approve-commit":
        atomic(folder / "pull-request.md", checks.report(job))
    project.save(job)
    return True


def gate(project, job):
    job["findings"] = checks.run_checks(project, job)
    event(job, "checks", passed=not job["findings"], tree=job["tree"],
          commands=job["checkSummary"])
    if job["findings"]:
        fail_round(job)
    else:
        intake = job["outputs"]["intake"]
        job["reviewers"] = ["review"]
        security = job["config"].get("securityGlobs", [])
        if intake["risk"] in ("medium", "high") or any(
                workspace.matches(path, security) for path in job["touched"]):
            job["reviewers"].append("security")
        if intake["area"] in ("frontend", "fullstack") or any(
                path.lower().endswith((".tsx", ".jsx", ".vue", ".html", ".svelte", ".razor"))
                for path in job["touched"]):
            job["reviewers"].append("accessibility")
        job["stage"] = "review"
        job["verifiedTree"] = job["tree"]
    project.save(job)


def drive(project, job, *, response=None, invoke=None):
    if response is not None and not job.get("waiting"):
        raise Problem("No pending manual prompt. Run the job first.")
    while job["stage"] in (*ROLES, "checks"):
        workspace.verify(job)
        role = job["stage"]
        if role == "checks":
            gate(project, job)
        elif not run_role(project, job, role, response, invoke):
            break
        response = None
    return job


def approve(project, job, step):
    if HUMAN.get(job["stage"]) != step:
        raise Problem(f"Cannot approve {step} from {job['stage']}.")
    root = workspace.verify(job)
    if step == "story":
        job["stage"] = "plan"
    elif step == "plan":
        area = job["outputs"]["intake"]["area"]
        job["stage"] = "frontend" if area == "frontend" else "backend"
    elif step == "checks":
        job["authorizedTree"] = job["tree"]
        job["stage"] = "checks"
    elif step == "commit":
        if (job["tree"] != job.get("verifiedTree") or not job["checkSummary"] or
                any(s["exit"] for s in job["checkSummary"]) or job["findings"] or
                not job["reviewers"] or any(job["outputs"][r]["verdict"] != "pass"
                                            for r in job["reviewers"])):
            raise Problem("Current changes require checks and passing reviews.")
        git(root, "commit", "-m", f"Implement reviewed task {job['id']}")
        job["commit"] = git(root, "rev-parse", "HEAD")
        job["stage"] = "committed"
        if git(root, "rev-parse", "HEAD^{tree}") != job["tree"]:
            job["stage"] = "blocked"
            job["findings"] = ["A commit hook changed the approved tree. Inspect the local commit."]
    event(job, f"approved-{step}", tree=job["tree"])
    project.save(job)


def feedback(project, job, note):
    if not note.strip() or len(note) > 8000:
        raise Problem("Enter feedback of 1–8,000 characters.")
    workspace.verify(job)
    if job["stage"] in ("needs-info", "declined", "approve-story", "approve-plan"):
        job["outputs"] = {}
        job["stage"] = "intake"
    elif job["stage"] in ("approve-checks", "approve-commit", "blocked") and not job.get("commit"):
        job["findings"].append(note)
        job["stage"] = "repair"
        job["round"] += 1
    else:
        raise Problem("Feedback is available at a human decision or a blocked task.")
    job["feedback"].append(note)
    event(job, "feedback", round=job["round"])
    project.save(job)


def operate(project, name, *, step=None, response=None, note=None, invoke=None, recheck=False):
    with lock(project.data / (job_id(name) + ".lock")):
        job = project.read(name)
        if step:
            approve(project, job, step)
        elif note is not None:
            feedback(project, job, note)
        elif recheck:
            if job["stage"] != "blocked" or not job.get("touched") or job.get("commit"):
                raise Problem("Recheck requires an uncommitted blocked change.")
            workspace.verify(job)
            job["round"] += 1
            ready_for_checks(project, job)
            event(job, "recheck-requested")
            project.save(job)
        return drive(project, job, response=response, invoke=invoke)


def switch(project, name, provider, role=None):
    """Re-route unfinished work without re-running earlier provider calls."""
    with lock(project.data / (job_id(name) + ".lock")):
        job = project.read(name)
        if job.get("commit"):
            raise Problem("This job is already committed.")
        cfg = job["config"]
        if role:
            cfg["roleProviders"][role] = provider
        else:
            cfg.update(provider=provider, roleProviders={})
        validate(cfg)
        if not role or job.get("waiting") == role:
            job.pop("waiting", None)
        event(job, "provider-changed", target=role or "all", selected=provider)
        project.save(job)
        return job
