"""Git isolation and validation of bounded, literal edits from providers."""
from __future__ import annotations

import fnmatch
import os
from pathlib import Path
import re
import stat

from .core import Problem, atomic, execute, git
from .project import RESERVED

DENIED = {".git", ".github", ".gitlab", ".fourline", ".claude", ".agents",
          ".codex", ".ssh", ".vscode", ".idea", ".husky", ".gitmodules",
          ".gitconfig", ".gitattributes", ".gitignore", ".npmrc", ".pypirc",
          ".netrc", "id_rsa", "id_ed25519", "credentials", "credentials.json",
          ".mcp.json", "agents.md", "claude.md", "node_modules", ".venv"}
PRIVATE = ("*.pem", "*.key", "*.pfx", "*.p12", "*.jks", ".env*", "*.env",
           "*secret*.json", "*credentials*.json", "*.kubeconfig")
FILE_LIMIT = 256_000


def allowed(name, protected=()):
    if not isinstance(name, str) or not name or len(name) > 400:
        return False
    if re.search(r'[\\:*?"<>|\x00-\x1f\x7f]', name):
        return False
    parts = name.lower().split("/")
    for p in parts:
        if (p in ("", ".", "..") or p.endswith((" ", ".")) or p in DENIED or
                p.split(".")[0] in RESERVED or re.fullmatch(r"git~\d+", p) or
                any(fnmatch.fnmatchcase(p, pat) for pat in PRIVATE)):
            return False
    return not any(fnmatch.fnmatchcase(name.lower(), pat.lower()) for pat in protected)


def safe_path(root, name, protected=()):
    if not allowed(name, protected):
        raise Problem(f"Unsafe or protected path {name!r}.")
    path = root
    for part in name.split("/"):
        path = path / part
        if path.is_symlink() or not path.resolve().is_relative_to(root.resolve()):
            raise Problem(f"Refusing a symlink or path outside the job at {name!r}.")
        if path.is_dir() and (path / ".git").exists():
            raise Problem(f"Nested repository at {name!r}.")
    return path


def source(root, name):
    path = safe_path(root, name)
    entry = git(root, "--literal-pathspecs", "ls-files", "-s", "--", name)
    if not entry.startswith(("100644 ", "100755 ")) or not path.is_file():
        raise Problem(f"Expected a tracked regular file at {name!r}.")
    if path.stat().st_size > FILE_LIMIT:
        raise Problem(f"{name} exceeds {FILE_LIMIT} bytes.")
    raw = path.read_bytes()
    if b"\x00" in raw:
        raise Problem(f"Binary data in {name}.")
    try:
        return raw.decode("utf-8")
    except UnicodeError as exc:
        raise Problem(f"Expected UTF-8 in {name}.") from exc


def index(root):
    return git(root, "write-tree")


def verify(job):
    """Use the verified index as the exact input to all checks and reviews."""
    root = Path(job["worktree"])
    if not root.is_dir() or Path(git(root, "rev-parse", "--show-toplevel")).resolve() != root:
        raise Problem("Missing or invalid job worktree.")
    if (git(root, "symbolic-ref", "--short", "HEAD") != job["branch"] or
            git(root, "rev-parse", "HEAD") != job.get("commit", job["base"]) or
            index(root) != job["tree"] or
            git(root, "diff", "--no-ext-diff", "--no-textconv", "--name-only", "-z") or
            git(root, "ls-files", "--others", "--exclude-standard", "-z")):
        raise Problem("Worktree changed outside Fourline. Inspect git status and restore "
                      "unexpected changes before resuming, or start a fresh job.")
    return root


def patch(job, *, binary=False):
    args = ["diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-color",
            "--no-renames", job["base"]]
    if binary:
        args.insert(1, "--binary")
    return git(Path(job["worktree"]), *args, "--") + "\n"


def changed(job):
    data = git(Path(job["worktree"]), "diff", "--cached", "--no-renames",
               "--name-only", "-z", job["base"], "--")
    return [p for p in data.split("\x00") if p]


def matches(name, patterns):
    return any(fnmatch.fnmatchcase(name.lower(), pat.lower()) for pat in patterns)


def apply(job, edits):
    """Validate the entire response in memory before touching the job worktree."""
    root = verify(job)
    if not isinstance(edits, list) or len(edits) > 60:
        raise Problem("Expected an edits array with at most 60 operations.")
    old, new, modes, views = {}, {}, {}, set()
    for edit in edits:
        if not isinstance(edit, dict) or set(edit) != {"path", "before", "after"}:
            raise Problem("Each edit needs exactly path, before and after.")
        name, before, after = edit["path"], edit["before"], edit["after"]
        path = safe_path(root, name, job["config"].get("protected", []))
        if matches(name, job["config"].get("protectExisting", [])) and git(
                root, "--literal-pathspecs", "ls-tree", "-z", job["base"], "--", name):
            raise Problem(f"Existing file protected by project policy at {name!r}.")
        if not isinstance(after, str) or "\x00" in after:
            raise Problem("after must be UTF-8 text.")
        if name not in old:
            if name.casefold() in views:
                raise Problem(f"Ambiguous path casing at {name}.")
            views.add(name.casefold())
            if path.exists():
                old[name] = source(root, name)
                modes[name] = stat.S_IMODE(path.stat().st_mode) & 0o777
            else:
                ignored = execute(["git", "check-ignore", "-q", "--", name],
                                  root, check=False)
                if ignored.returncode != 1:
                    raise Problem(f"Cannot create ignored or invalid file {name!r}.")
                old[name] = None
                modes[name] = 0o644
            new[name] = old[name]
        text = new[name]
        if text is None:
            if before is not None or not after:
                raise Problem(f"New file {name} needs before=null and nonempty after.")
            new[name] = after
        else:
            if not isinstance(before, str) or not before:
                raise Problem(f"Expected a nonempty literal before for {name}.")
            if "\r\n" in text:
                before = before.replace("\r\n", "\n").replace("\n", "\r\n")
                after = after.replace("\r\n", "\n").replace("\n", "\r\n")
            if text.count(before) != 1:
                raise Problem(f"before must match exactly once in {name}.")
            new[name] = text.replace(before, after, 1)
        if len(new[name].encode("utf-8")) > FILE_LIMIT:
            raise Problem(f"Result too large in {name}.")
    if not new:
        return
    if len(new) > 24 or sum(len(s) for s in new.values()) > 1_000_000:
        raise Problem("Limit each response to 24 files and one million characters.")
    touched = []
    try:
        for name, text in new.items():
            path = safe_path(root, name)
            atomic(path, text)
            touched.append(name)
            os.chmod(path, modes[name])
        git(root, "--literal-pathspecs", "add", "--", *new)
        next_tree = index(root)
        for name in changed(job):
            safe_path(root, name, job["config"].get("protected", []))
        if len(patch(job)) > 96_000:
            raise Problem("The job diff exceeds 96,000 characters. Break up the task.")
    except Exception:
        for name in reversed(touched):
            path = root / name
            if old[name] is None:
                path.unlink(missing_ok=True)
            else:
                atomic(path, old[name])
                os.chmod(path, modes[name])
        git(root, "read-tree", job["tree"])
        raise
    job["tree"] = next_tree


def add_tree(project, job):
    root = Path(job["worktree"])
    if root.parent.is_symlink() or root.exists() or root.is_symlink():
        raise Problem(f"Worktree path already exists or is a link. Inspect {root}.")
    root.parent.mkdir(parents=True, exist_ok=True)
    git(project.root, "worktree", "add", "-b", job["branch"], str(root), job["base"])
    return verify(job)
