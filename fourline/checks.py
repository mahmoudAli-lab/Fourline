"""Run project-owned commands against the exact change the operator approved."""
from __future__ import annotations

import re
import time

from . import workspace
from .core import Problem, atomic, child_env, clean, execute
from .project import expand


def run_checks(project, job):
    root, cfg = workspace.verify(job), job["config"]
    if job.get("authorizedTree") != job["tree"]:
        raise Problem("This tree has no approval to execute checks.")
    results, findings = [], []
    log = project.files(job["id"]) / f"checks-{job['round']}.log"
    records = []
    for command in cfg["checks"]:
        argv = expand(command)
        start = time.monotonic()
        try:
            result = execute(argv, root, env=child_env(), check=False, timeout=cfg["timeoutSeconds"])
            output = clean(result.stdout + "\n" + result.stderr)
            code = result.returncode
            if re.search(r"\bRan 0 tests? in\b", output) and "unittest" in argv:
                code = 1
                output += "\nNo unittest cases discovered. Check the discovery directory."
        except Problem as exc:
            code, output = -1, str(exc)
        seconds = round(time.monotonic() - start, 2)
        records.append(f"$ {command!r}\nexit={code}  duration={seconds}s\n{output[-60000:]}\n")
        atomic(log, "\n".join(records))
        workspace.verify(job)
        results.append({"argv": command, "exit": code, "seconds": seconds})
        if code:
            reason = f"{command!r} exited {code}."
            if cfg.get("shareFailureOutput"):
                reason += "\n" + output[-3500:]
            findings.append(reason)
            break
    job["checkSummary"] = results
    job["lastLog"] = str(log)
    return findings


def report(job):
    files = workspace.changed(job)
    docs = job["outputs"]
    lines = ["# " + job["request"].splitlines()[0].lstrip("# ")[:130], "",
             "## Acceptance criteria", "", docs["story"]["summary"], "",
             "## Implementation", ""]
    for role in ("backend", "frontend", "tests", "repair"):
        if role in docs:
            lines.extend([f"**{role.title()}**", "", docs[role]["summary"], ""])
    comparison = docs.get("review", {}).get("planChanges")
    if comparison:
        lines.extend(["## Changes from the approved plan", "", comparison, ""])
    lines.extend(["## Files", "", *[f"- `{name}`" for name in files], "", "## Checks", ""])
    for item in job["checkSummary"]:
        lines.append(f"- Passed {item['argv']!r} ({item['seconds']}s)")
    lines.extend(["", "## Review", "", f"Risk assessed as **{docs['intake']['risk']}**.", ""])
    for role in job["reviewers"]:
        lines.extend([f"**{role.title()}**", "", docs[role]["summary"], ""])
    if job.get("issue"):
        lines.extend([f"Closes #{job['issue']}", ""])
    lines += ["## Human review", "", "- [ ] Verify the diff and acceptance criteria.",
              "- [ ] Confirm compatibility, deployment and rollback.",
              "- [ ] Confirm remote CI and required approvals before merge.", ""]
    return "\n".join(lines)
