from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest

from fourline import cli, dashboard, providers
from fourline.core import Problem, dump
from .support import Repo, PASS, reply


def snapshot(path):
    html = path.read_text(encoding="utf-8")
    return json.loads(html.split('id="snapshot">', 1)[1].split("</script>", 1)[0])


class SampleTests(unittest.TestCase):
    def test_sample_without_repo_or_provider(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(StringIO()):
            target = Path(tmp) / "preview.html"
            args = cli.parser().parse_args(["-C", tmp, "board", "--sample", "--output", str(target)])
            self.assertEqual(cli.dispatch(args), 0)
            data = snapshot(target)
            self.assertTrue(data["sample"])
            self.assertEqual(len(data["jobs"]), 6)
            self.assertEqual([e["passed"] for e in data["jobs"][0]["events"]
                              if e["action"] == "checks"], [False, True])
            html = target.read_text(encoding="utf-8")
            self.assertIn("data:image/png;base64,iVBOR", html)
            self.assertNotIn("__FOURLINE_", html)
            self.assertNotIn("innerHTML", html)
            self.assertNotIn("<script src", html)
            with self.assertRaises(ValueError):
                dashboard.sample(output=target)
            with self.assertRaises(ValueError):
                dashboard.sample(output=target.with_suffix(".txt"))

    def test_optional_comparison(self):
        self.assertEqual(providers.parse("review", dump(PASS)), PASS)
        for invalid in [True, [], "   ", "a" * 4001]:
            with self.subTest(value=type(invalid)), self.assertRaises(Problem):
                providers.parse("review", dump(dict(PASS, planChanges=invalid)))


class DashboardTests(Repo):
    def test_private_summary_and_pr_comparison(self):
        self.create()
        changes = "Special comparison </script> — scope preserved."

        def compare(job, role, message):
            if role == "review":
                self.assertIn("planChanges", message)
                return dump(dict(PASS, planChanges=changes)), {}
            return reply(job, role, message)

        job = self.advance(None, "story", "plan", "checks", invoke=compare)
        self.assertEqual(job["outputs"]["plan"]["summary"], "Change app.py.")
        self.assertIn(changes, (self.p.files("two") / "pull-request.md").read_text(encoding="utf-8"))
        normal = dashboard.render(self.p)
        private = dashboard.render(self.p, details=True)
        self.assertNotEqual(normal, private)
        self.assertNotIn("notes", snapshot(normal)["jobs"][0])
        self.assertNotIn("Special comparison", normal.read_text(encoding="utf-8"))
        self.assertNotIn(changes, private.read_text(encoding="utf-8"))
        detail = snapshot(private)["jobs"][0]
        self.assertEqual(detail["notes"]["planChanges"], changes)
        self.assertNotIn("config", detail)
        self.assertNotIn("commands", json.dumps(detail))
        self.assertNotIn("edits", json.dumps(detail))

    def test_skills_preserve_project_instructions(self):
        before = self.p.config.read_bytes()
        for name in ("AGENTS.md", "CLAUDE.md"):
            (self.root / name).write_text("Team rules", encoding="utf-8")
        with redirect_stdout(StringIO()):
            self.p.init(skills=True)
            for base in (".claude", ".agents"):
                for skill in ("fourline", "fourline-adr", "fourline-handoff"):
                    path = self.root / base / "skills" / skill / "SKILL.md"
                    self.assertIn("name: " + skill + "\n", path.read_text(encoding="utf-8"))
            path.write_text("Custom skill", encoding="utf-8")
            self.p.init("dotnet", "codex", skills=True)
        self.assertEqual(path.read_text(encoding="utf-8"), "Custom skill")
        self.assertEqual(before, self.p.config.read_bytes())
        for name in ("AGENTS.md", "CLAUDE.md"):
            self.assertEqual((self.root / name).read_text(encoding="utf-8"), "Team rules")
