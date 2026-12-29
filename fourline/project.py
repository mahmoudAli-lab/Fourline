"""Non-destructive project setup and per-job configuration snapshots."""
from __future__ import annotations

import hashlib
from importlib import resources
import os
from pathlib import Path
import re
import shutil
import sys

from .core import Problem, asset, atomic, dump, git, now, read_json

PROVIDERS = ("manual", "claude", "codex", "openai", "anthropic", "command")
PROFILES = ("auto", "python", "pytest", "node", "dotnet", "go", "rust", "custom")
ROLES = ("intake", "story", "plan", "backend", "frontend", "tests", "review",
         "security", "accessibility", "repair")
RESERVED = {"con", "aux", "prn", "nul", *(f"{p}{i}" for p in ("lpt", "com") for i in range(10))}


def skill_files():
    """Load the same guides from a checkout, installed wheel or portable archive."""
    directory = resources.files("fourline").joinpath("_skills")
    if not directory.is_dir():
        directory = Path(__file__).resolve().parents[1] / "skills"
    guides = {}
    for entry in sorted(directory.iterdir(), key=lambda p: p.name):
        if not re.fullmatch(r"fourline(?:-[a-z0-9]+)*", entry.name) or not entry.is_dir():
            continue
        guides[entry.name] = entry.joinpath("SKILL.md").read_text(encoding="utf-8")
    if "fourline" not in guides:
        raise Problem("Missing Fourline skills. Reinstall the runner from a complete distribution.")
    return guides


def job_id(value):
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,47}", value) or value in RESERVED:
        raise Problem("Use 1–48 lowercase letters, digits and hyphens, beginning with a letter or digit.")
    return value


def validate_argv(args):
    return isinstance(args, list) and bool(args) and all(
        isinstance(arg, str) and arg.strip() and "\x00" not in arg for arg in args)


def validate(cfg):
    if not isinstance(cfg, dict) or cfg.get("version") != 1:
        raise Problem("Expected a version 1 Fourline configuration.")
    if cfg.get("provider") not in PROVIDERS:
        raise Problem(f"Choose a provider from {', '.join(PROVIDERS)}.")
    routing = cfg.get("roleProviders", {})
    if not isinstance(routing, dict) or any(
            k not in ROLES or v not in PROVIDERS for k, v in routing.items()):
        raise Problem("Invalid roleProviders. See docs/providers.md.")
    if "command" in (cfg["provider"], *routing.values()) and not validate_argv(cfg.get("command")):
        raise Problem("The command provider needs a nonempty command array.")
    for key, low, high in (("maxRepairs", 0, 5), ("timeoutSeconds", 1, 7200)):
        if type(cfg.get(key)) is not int or not low <= cfg[key] <= high:
            raise Problem(f"{key} must be an integer from {low} to {high}.")
    checks = cfg.get("checks")
    if not isinstance(checks, list) or not checks or not all(validate_argv(c) for c in checks):
        raise Problem("Configure at least one real check in .fourline/config.json. "
                      'Example: "checks": [["{python}", "-m", "pytest", "-q"]]')
    for field in ("protected", "protectExisting", "securityGlobs"):
        if not isinstance(cfg.get(field, []), list) or not all(
                isinstance(p, str) and p for p in cfg.get(field, [])):
            raise Problem(f"{field} must be a list of path globs.")
    if type(cfg.get("shareFailureOutput", False)) is not bool:
        raise Problem("shareFailureOutput must be true or false.")


def detect(root):
    checks = []
    if any(root.glob("*.sln*")) or any(root.glob("*.csproj")):
        checks.append("dotnet")
    if (root / "package.json").is_file():
        checks.append("node")
    if (root / "go.mod").is_file():
        checks.append("go")
    if (root / "Cargo.toml").is_file():
        checks.append("rust")
    if (root / "pytest.ini").is_file() or (root / "conftest.py").is_file():
        checks.append("pytest")
    elif (root / "pyproject.toml").is_file() or any(root.glob("*.py")):
        checks.append("python")
    return checks[0] if len(checks) == 1 else "custom"


def defaults(profile, provider):
    commands = {
        "python": [["{python}", "-m", "unittest", "discover", "-v"]],
        "pytest": [["{python}", "-m", "pytest", "-q"]],
        "node": [["npm", "ci"], ["npm", "test"]],
        "dotnet": [["dotnet", "test"]],
        "go": [["go", "test", "./..."]],
        "rust": [["cargo", "test"]],
        "custom": []
    }
    return {"version": 1, "provider": provider, "roleProviders": {}, "command": [],
            "timeoutSeconds": 600, "maxRepairs": 1, "shareFailureOutput": False,
            "protected": ["infra/*", "deploy/*", "migrations/*", "*/migrations/*"],
            "protectExisting": [],
            "securityGlobs": ["*auth*", "*permission*", "*payment*", "*token*", "*login*",
                              "*security*", "*package.json", "*.csproj"],
            "checks": commands[profile]}


def expand(argv):
    return [sys.executable if a == "{python}" else a for a in argv]


class Project:
    def __init__(self, path):
        try:
            self.root = Path(git(path, "rev-parse", "--show-toplevel")).resolve()
        except Problem as exc:
            raise Problem("Run inside a Git repository. Check that git is on PATH.") from exc
        common = Path(git(self.root, "rev-parse", "--path-format=absolute",
                          "--git-common-dir")).resolve()
        self.data = common / "fourline"
        self.jobs = self.data / "jobs"
        self.folder = self.root / ".fourline"
        self.config = self.folder / "config.json"
        token = hashlib.sha256(str(common).encode()).hexdigest()[:10]
        self.trees = self.root.parent / (".fourline-" + token)

    def init(self, profile="auto", provider="manual", skills=False):
        if profile == "auto":
            profile = detect(self.root)
        items = {self.config: dump(defaults(profile, provider)),
                 self.folder / "context.md": asset("context.md")}
        if skills:
            for skill, guide in skill_files().items():
                for name in (".claude", ".agents"):
                    items[self.root / name / "skills" / skill / "SKILL.md"] = guide
        for path, content in items.items():
            if any(parent.is_symlink() for parent in path.parents if parent.is_relative_to(self.root)):
                raise Problem(f"Refusing a symlinked configuration directory for {path}")
            if path.exists() or path.is_symlink():
                print(f"Kept {path.relative_to(self.root)}")
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("x", encoding="utf-8", newline="\n") as f:
                    f.write(content)
                print(f"Created {path.relative_to(self.root)}")
        print("Review the project context and checks before creating jobs.")
        if not read_json(self.config).get("checks"):
            print("No checks selected. Add your build and test commands to .fourline/config.json.")

    def snapshot(self, provider=None, reviewer=None):
        if not self.config.is_file():
            raise Problem("Run fourline init first.")
        if any(f.is_symlink() for f in (self.folder, self.config, self.folder / "context.md")):
            raise Problem("Use regular files for project configuration and context.")
        cfg = read_json(self.config)
        if not isinstance(cfg, dict):
            raise Problem("Expected a configuration object.")
        if provider:
            cfg["provider"] = provider
        if reviewer and isinstance(cfg.get("roleProviders", {}), dict):
            for name in ("review", "security", "accessibility"):
                cfg.setdefault("roleProviders", {})[name] = reviewer
        validate(cfg)
        cfg.setdefault("roleProviders", {})
        context = (self.folder / "context.md").read_text(encoding="utf-8-sig")
        if len(context) > 16000:
            raise Problem("Shorten .fourline/context.md to 16,000 characters.")
        cfg["context"] = context
        return cfg

    def doctor(self):
        cfg = self.snapshot()
        print(f"Project   {self.root}\nRevision  {git(self.root, 'rev-parse', '--short', 'HEAD')}")
        print(f"Provider  {cfg['provider']}   Overrides  {cfg['roleProviders']}")
        names = {cmd[0] for cmd in map(expand, cfg["checks"])}
        configured = {cfg["provider"], *cfg["roleProviders"].values()}
        for p in configured - {"manual", "openai", "anthropic"}:
            names.add(expand(cfg["command"])[0] if p == "command" else p)
        missing = []
        for api in sorted(configured & {"openai", "anthropic"}):
            for suffix in ("API_KEY", "MODEL"):
                name = f"{api.upper()}_{suffix}"
                print(f"{name} -> {'set' if os.environ.get(name) else 'missing'}")
                if not os.environ.get(name):
                    missing.append(name)
        for name in sorted(names):
            found = shutil.which(name)
            print(f"{name} -> {found or 'missing'}")
            if not found:
                missing.append(name)
        if missing:
            raise Problem("Supply missing commands or environment variables, or adjust the configuration.")
        print("Configured commands found. Credentials and test results are checked only during a run.")

    def files(self, name):
        return self.jobs / job_id(name)

    def read(self, name):
        path = self.files(name) / "job.json"
        if not path.is_file():
            raise Problem(f"Unknown job {name}. Run fourline status.")
        return read_json(path)

    def list(self):
        return [self.read(path.parent.name) for path in sorted(self.jobs.glob("*/job.json"))]

    def save(self, job):
        job["updated"] = now()
        atomic(self.files(job["id"]) / "job.json", dump(job))
