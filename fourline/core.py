"""Small, dependency-free primitives shared by the CLI and job runner."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
from importlib import resources
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile


class Problem(Exception):
    """An actionable error suitable for display at the command line."""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def asset(name):
    file = resources.files("fourline").joinpath("assets")
    for component in name.split("/"):
        file = file.joinpath(component)
    return file.read_text(encoding="utf-8")


def clean(text):
    """Keep terminal escape codes from logs, tasks and model replies off screen."""
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]", "", text)


def dump(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + "\n"


def atomic(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(content if isinstance(content, bytes) else content.encode("utf-8"))
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (ValueError, OSError) as exc:
        raise Problem(f"Cannot read {path}. {exc}") from exc


@contextmanager
def lock(path):
    """Process-scoped lock. The kernel releases it even after an interrupted run."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as handle:
        handle.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise Problem(f"Another process holds {path.name}. Try again later.") from exc
        try:
            yield
        finally:
            # A concurrent subprocess can briefly hold a duplicate descriptor
            # between fork and exec. Closing only our copy can leave a stale lock.
            if os.name == "nt":
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


def execute(argv, cwd, *, stdin=None, timeout=120, env=None, check=True):
    try:
        result = subprocess.run(
            argv, cwd=cwd, input=stdin, encoding="utf-8", errors="replace",
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout,
            env=env, shell=False, **({"stdin": subprocess.DEVNULL} if stdin is None else {}))
    except subprocess.TimeoutExpired as exc:
        raise Problem(f"{argv[0]} timed out after {timeout}s.") from exc
    except OSError as exc:
        raise Problem(f"Cannot start {argv[0]} in {cwd}. {exc}") from exc
    if check and result.returncode:
        reason = (result.stderr or result.stdout).strip()
        raise Problem(f"{argv[0]} exited {result.returncode}. {clean(reason[-1400:])}")
    return result


def git(cwd, *args):
    return execute(["git", "--no-pager", *args], cwd).stdout.rstrip("\n")


def child_env():
    """Do not hand the project's checks credentials for the providers or GitHub."""
    denied = ("OPENAI_", "ANTHROPIC_", "CLAUDE_CODE_", "CODEX_", "GITHUB_", "GH_",
              "GIT_CONFIG_", "AWS_", "AZURE_", "GOOGLE_APPLICATION_CREDENTIALS")
    result = {k: v for k, v in os.environ.items()
              if not k.upper().startswith(denied) and
              not k.upper().endswith(("_TOKEN", "_API_KEY", "_PASSWORD", "_SECRET"))}
    result["PYTHONDONTWRITEBYTECODE"] = "1"
    return result
