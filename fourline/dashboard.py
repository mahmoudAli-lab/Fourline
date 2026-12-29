"""Generate a private, standalone snapshot with no server or third-party assets."""
from __future__ import annotations

import base64
from importlib import resources
import json
from pathlib import Path
import tempfile
import webbrowser

from .core import asset, atomic, now
from .engine import HUMAN


def hint(job):
    name, stage = job["id"], job["stage"]
    if job.get("waiting"):
        return f"fourline respond {name} reply.txt"
    if stage in HUMAN:
        return f"fourline approve {name} {HUMAN[stage]}"
    if stage == "blocked" and job.get("commit"):
        return f"fourline show {name}"
    if stage in ("needs-info", "declined", "blocked"):
        return f'fourline feedback {name} "Your clarification"'
    if stage == "committed":
        return f"git diff {job['base'][:12]}..{job['branch']}"
    if stage == "published":
        return job.get("pr", "")
    return f"fourline run {name}"


def brief(job, *, details=False):
    result = {k: job.get(k) for k in ("id", "stage", "waiting", "round", "branch",
                                      "base", "commit", "updated", "touched", "issue")}
    result["title"] = job["request"].splitlines()[0][:140]
    result["risk"] = job["outputs"].get("intake", {}).get("risk", "unrated")
    result["next"] = hint(job)
    if details:
        notes = {}
        for role in ("story", "plan", "backend", "frontend", "tests", "repair",
                     "review", "security", "accessibility"):
            doc = job["outputs"].get(role, {})
            if "summary" in doc:
                notes[role] = doc["summary"]
            if role == "review" and "planChanges" in doc:
                notes["planChanges"] = doc["planChanges"]
        result["notes"] = notes
    result["events"] = []
    for event in job["history"]:
        item = {key: event[key] for key in ("at", "action", "provider", "seconds", "passed",
                                           "input_tokens", "output_tokens", "total_cost_usd")
                if key in event}
        if "commands" in event:
            item["seconds"] = round(sum(c["seconds"] for c in event["commands"]), 2)
        result["events"].append(item)
    return result


def render(project, *, output=None, launch=False, details=False):
    jobs = sorted(project.list(), key=lambda j: j["updated"], reverse=True)
    data = {"project": project.root.name, "generated": now(), "details": details,
            "jobs": [brief(j, details=details) for j in jobs]}
    name = "board-private.html" if details else "board.html"
    return _write(data, project.data / name, output, launch)


def sample(*, output=None, launch=False):
    from .sample import examples
    data = {"project": "northstar-shop", "generated": now(), "sample": True,
            "details": True, "jobs": [brief(j, details=True) for j in examples()]}
    target = Path(tempfile.mkdtemp(prefix="fourline-")) / "sample.html" if output is None else None
    return _write(data, target, output, launch)


def _write(data, default, output, launch):
    path = default if output is None else Path(output).expanduser().absolute()
    if output is not None and (path.exists() or path.is_symlink() or path.suffix.lower() != ".html"):
        raise ValueError("Choose a new .html file for --output.")
    icon = resources.files("fourline").joinpath("assets").joinpath("fourline.png").read_bytes()
    text = asset("board.html").replace("__FOURLINE_LOGO__", base64.b64encode(icon).decode("ascii"))
    payload = json.dumps(data, ensure_ascii=True).replace("<", "\\u003c").replace(">", "\\u003e")
    text = text.replace("__FOURLINE_DATA__", payload)
    atomic(path, text)
    if launch:
        webbrowser.open(path.as_uri())
    return path
