"""Generate a private, standalone snapshot with no server or third-party assets."""
from __future__ import annotations

import json
from pathlib import Path
import webbrowser

from .core import asset, atomic, now
from .engine import HUMAN


def hint(job):
    name, stage = job["id"], job["stage"]
    if job.get("waiting"):
        return f"fourline respond {name} reply.txt"
    if stage in HUMAN:
        return f"fourline approve {name} {HUMAN[stage]}"
    if stage in ("needs-info", "declined", "blocked"):
        return f'fourline feedback {name} "Your clarification"'
    if stage == "committed":
        return f"git diff {job['base'][:12]}..{job['branch']}"
    if stage == "published":
        return job.get("pr", "")
    return f"fourline run {name}"


def brief(job):
    result = {k: job.get(k) for k in ("id", "stage", "waiting", "round", "branch",
                                      "base", "commit", "updated", "touched", "issue")}
    result["title"] = job["request"].splitlines()[0][:140]
    result["risk"] = job["outputs"].get("intake", {}).get("risk", "unrated")
    result["next"] = hint(job)
    result["events"] = []
    for event in job["history"]:
        item = {key: event[key] for key in ("at", "action", "provider", "seconds", "passed",
                                           "input_tokens", "output_tokens", "total_cost_usd")
                if key in event}
        if "commands" in event:
            item["seconds"] = round(sum(c["seconds"] for c in event["commands"]), 2)
        result["events"].append(item)
    return result


def render(project, *, output=None, launch=False):
    jobs = sorted(project.list(), key=lambda j: j["updated"], reverse=True)
    data = {"project": project.root.name, "generated": now(), "jobs": [brief(j) for j in jobs]}
    payload = json.dumps(data, ensure_ascii=True).replace("<", "\\u003c").replace(">", "\\u003e")
    text = asset("board.html").replace("__FOURLINE_DATA__", payload)
    path = project.data / "board.html" if output is None else Path(output).resolve()
    if output is not None and (path.exists() or path.suffix.lower() != ".html"):
        raise ValueError("Choose a new .html file for --output.")
    atomic(path, text)
    if launch:
        webbrowser.open(path.as_uri())
    return path
