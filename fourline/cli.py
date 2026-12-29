"""The public command line. Work from the repository that owns the jobs."""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys
import tempfile

from . import __version__, dashboard, demo, engine, github
from .core import Problem, clean, dump
from .project import Project, PROFILES, PROVIDERS, ROLES


def options(cmd):
    cmd.add_argument("--provider", choices=PROVIDERS, help="override default provider for this job")
    cmd.add_argument("--reviewer", choices=PROVIDERS, help="override all review providers")
    cmd.add_argument("--include", action="append", default=[], metavar="PATH",
                     help="include one tracked UTF-8 source in prompts, repeat as needed")


def parser():
    p = argparse.ArgumentParser(prog="fourline", description="From a task to a tested Git branch.")
    p.add_argument("--version", action="version", version=__version__)
    p.add_argument("-C", "--project", type=Path, default=Path.cwd(), help="target Git repository")
    sub = p.add_subparsers(dest="action", required=True, metavar="COMMAND")

    def cmd(name, help_text, id_arg=False):
        c = sub.add_parser(name, help=help_text, description=help_text)
        if id_arg:
            c.add_argument("id", help="job ID")
        return c

    demo_cmd = cmd("demo", "run an offline example in a new disposable repository")
    demo_cmd.add_argument("--dir", type=Path, help="new directory outside any existing repository")
    init = cmd("init", "add context and project checks, keeping existing files")
    init.add_argument("--profile", default="auto", choices=PROFILES)
    init.add_argument("--provider", default="manual", choices=PROVIDERS)
    init.add_argument("--skills", action="store_true", help="install optional Claude Code and Codex skills")
    cmd("doctor", "check configuration, Git revision and executable paths")
    new = cmd("new", "create an isolated job at current HEAD", True)
    source = new.add_mutually_exclusive_group(required=True)
    source.add_argument("task", nargs="?", help="task description")
    source.add_argument("--file", type=Path, help="read the task from a UTF-8 file")
    options(new)
    sync = cmd("sync", "import GitHub issues locally without running them")
    sync.add_argument("--issue", type=int, help="one explicit issue instead of a label search")
    sync.add_argument("--limit", type=int, default=10)
    sync.add_argument("--label", default="factory")
    options(sync)
    run = cmd("run", "run selected jobs to their next human checkpoint")
    run.add_argument("ids", nargs="*", metavar="ID")
    run.add_argument("--all", action="store_true", help="resume all runnable jobs")
    run.add_argument("--jobs", type=int, default=1, help="concurrency between jobs (1–8)")
    respond = cmd("respond", "supply the pending manual reply and resume", True)
    respond.add_argument("file", type=Path, help="UTF-8 response text or JSON")
    switch = cmd("use", "switch provider for all remaining roles or one role, without running", True)
    switch.add_argument("provider", choices=PROVIDERS)
    switch.add_argument("--role", choices=ROLES)
    approve = cmd("approve", "approve the current checkpoint and resume", True)
    approve.add_argument("step", choices=engine.HUMAN.values())
    feedback = cmd("feedback", "provide a clarification or request another revision", True)
    feedback.add_argument("note")
    cmd("recheck", "request another check of a blocked change after fixing the environment", True)
    cmd("show", "show the current decision, findings and artifact paths", True)
    cmd("status", "list local jobs").add_argument("--json", action="store_true")
    board = cmd("board", "generate a local, offline HTML dashboard snapshot")
    board.add_argument("--output", type=Path, help="write a new HTML file at this path")
    board.add_argument("--open", action="store_true", help="open in the default browser")
    mode = board.add_mutually_exclusive_group()
    mode.add_argument("--sample", action="store_true", help="explore fictional jobs outside any repository")
    mode.add_argument("--details", action="store_true",
                      help="include private story, plan and review summaries in a separate snapshot")
    cmd("pr", "push the approved commit to origin and open a GitHub draft PR", True)
    return p


def describe(project, job):
    folder, name, stage = project.files(job["id"]), job["id"], job["stage"]
    print(f"\n{name}  [{stage}]  round {job['round']}  {job['branch']}")
    print(f"Worktree   {job['worktree']}\nArtifacts  {folder}")
    if job.get("waiting"):
        print(f"Send {folder / 'prompt.md'} to your assistant. Save only its answer as reply.txt.")
    if job.get("lastLog"):
        print(f"Check log  {job['lastLog']}")
    if job.get("findings"):
        print(clean("\n".join(job["findings"])))
    if stage in ("approve-story", "approve-plan", "needs-info", "declined"):
        intake = job["outputs"]["intake"]
        print(clean(f"\n{intake['area']} • {intake['risk']} risk\n" + intake["summary"]))
        if stage in ("approve-story", "approve-plan"):
            print(clean("\n" + job["outputs"][engine.HUMAN[stage]]["summary"]))
    if stage == "approve-checks":
        print(f"\nInspect {folder / 'changes.patch'} before running these commands:")
        for argv in job["config"]["checks"]:
            print("  " + clean(repr(argv)))
        print("Approval executes project code locally. Only approve trusted changes.")
    if stage in ("approve-commit", "committed", "published"):
        print(f"Review     {folder / 'pull-request.md'}")
        print(f"Diff       {folder / 'changes.patch'}")
    if stage == "approve-commit":
        print("Approving creates a local Git commit. Publishing is a separate action.")
    if stage == "committed":
        print(f"Commit     {job['commit'][:12]} (local only)")
    print("Next       " + clean(dashboard.hint(job)))


def run_many(project, args):
    if (not args.all and not args.ids) or (args.all and args.ids) or not 1 <= args.jobs <= 8:
        raise Problem("Use run ID [ID ...] or run --all, with --jobs between 1 and 8.")
    names = ([j["id"] for j in project.list() if j["stage"] in (*ROLES, "checks")]
             if args.all else list(dict.fromkeys(args.ids)))
    if not names:
        print("No runnable jobs. See fourline status.")
        return 0
    failed = False
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        futures = {name: pool.submit(engine.operate, project, name) for name in names}
        for name, result in futures.items():
            try:
                job = result.result()
                describe(project, job)
                failed |= job["stage"] in ("blocked", "declined")
            except (Problem, OSError, ValueError) as exc:
                print(clean(f"{name}: {exc}"), file=sys.stderr)
                failed = True
    return 1 if failed else 0


def dispatch(args):
    action = args.action
    if action == "board" and args.sample:
        print(dashboard.sample(output=args.output, launch=args.open).as_uri())
        return 0
    if action == "demo":
        target = args.dir or Path(tempfile.mkdtemp(prefix="fourline-")) / "shop"
        project, job = demo.run(target)
        describe(project, job)
        print(f"Demo repo  {project.root}")
        print(f"Dashboard  {dashboard.render(project).as_uri()}")
        return 0
    project = Project(args.project)
    if action == "init":
        project.init(args.profile, args.provider, args.skills)
    elif action == "doctor":
        project.doctor()
    elif action in ("new", "sync"):
        opts = dict(provider=args.provider, reviewer=args.reviewer, include=args.include)
        if action == "new":
            text = args.file.read_text(encoding="utf-8-sig") if args.file else args.task
            jobs = [engine.create(project, args.id, text, **opts)]
        else:
            jobs = github.sync(project, issue=args.issue, label=args.label, limit=args.limit, **opts)
        if not jobs:
            print("No matching issues.")
        for job in jobs:
            describe(project, job)
    elif action == "run":
        return run_many(project, args)
    elif action == "use":
        describe(project, engine.switch(project, args.id, args.provider, args.role))
    elif action in ("approve", "respond", "feedback", "recheck", "show"):
        if action == "show":
            job = project.read(args.id)
        else:
            job = engine.operate(project, args.id, step=getattr(args, "step", None),
                                 note=getattr(args, "note", None), recheck=action == "recheck",
                                 response=args.file.read_text(encoding="utf-8-sig")
                                 if action == "respond" else None)
        describe(project, job)
        return int(action != "show" and job["stage"] in ("blocked", "declined"))
    elif action == "status":
        jobs = project.list()
        if args.json:
            print(dump([dashboard.brief(j) for j in jobs]), end="")
        elif not jobs:
            print("No jobs yet. Use fourline new or fourline sync.")
        else:
            for job in jobs:
                stage = "reply-" + job["waiting"] if job.get("waiting") else job["stage"]
                print(clean(f"{job['id']:<20} {stage:<20} {job['request'].splitlines()[0][:72]}"))
    elif action == "board":
        print(dashboard.render(project, output=args.output, launch=args.open, details=args.details).as_uri())
    elif action == "pr":
        print(clean(github.publish(project, args.id)))
    return 0


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")
    try:
        return dispatch(parser().parse_args())
    except (Problem, OSError, ValueError) as exc:
        print(clean(f"Fourline: {exc}"), file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nInterrupted. Check job status and worktree before resuming.", file=sys.stderr)
        return 130
