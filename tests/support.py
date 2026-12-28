from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import tempfile
import unittest

from fourline import engine
from fourline.core import atomic, dump, git, read_json
from fourline.project import Project

INTAKE = {"decision": "accept", "area": "backend", "risk": "low", "summary": "Change the constant."}
EDIT = {"path": "app.py", "before": "n = 1", "after": "n = 2"}
PASS = {"verdict": "pass", "summary": "Verified the constant and assertion."}
CHANGE = {"summary": "Increase by one", "edits": [EDIT]}
SKIP = {"summary": "Existing check covers the change.", "edits": []}


def reply(job, role, message):
    result = {"intake": INTAKE, "story": "AC1. n equals two.", "plan": "Change app.py.",
              "backend": CHANGE, "frontend": SKIP, "tests": SKIP, "repair": SKIP,
              "review": PASS, "security": PASS, "accessibility": PASS}[role]
    return (result if isinstance(result, str) else dump(result)), {}


class Repo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.space = Path(tmp.name).resolve()
        self.root = self.space / "shop with spaces"
        self.root.mkdir()
        git(self.root, "init", "-b", "main")
        for key, value in [("user.email", "test@example.invalid"), ("user.name", "Tests"),
                           ("commit.gpgsign", "false"), ("core.autocrlf", "false")]:
            git(self.root, "config", key, value)
        atomic(self.root / "app.py", "n = 1\n")
        atomic(self.root / "check.py", "from app import n\nassert n == 2\n")
        atomic(self.root / ".gitignore", "__pycache__/\nignored.txt\n")
        self.p = Project(self.root)
        with redirect_stdout(StringIO()):
            self.p.init("python")
        self.configure(checks=[["{python}", "check.py"]])
        git(self.root, "add", ".")
        git(self.root, "commit", "-m", "Base")

    def configure(self, **kwargs):
        cfg = read_json(self.p.config)
        cfg.update(kwargs)
        atomic(self.p.config, dump(cfg))

    def create(self, name="two", **kw):
        return engine.create(self.p, name, "Change n to two", include=["app.py"], **kw)

    def advance(self, *steps, name="two", invoke=reply):
        for step in steps:
            job = engine.operate(self.p, name, step=step, invoke=invoke)
        return job
