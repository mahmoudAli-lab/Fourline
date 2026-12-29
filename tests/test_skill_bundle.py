"""Check parity of the guided workflow in source and packaged distributions."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from fourline.project import skill_files
from fourline.core import git


class SkillBundleTests(unittest.TestCase):
    def test_source_has_all_guides(self):
        guides = skill_files()
        self.assertEqual(len(guides), 12)
        for name, body in guides.items():
            self.assertTrue(body.startswith(f"---\nname: {name}\n"))
        self.assertIn("guided mode", guides["fourline"])

    def test_portable_installs_same_guides_outside_source(self):
        root = Path(__file__).resolve().parents[1]
        subprocess.run([sys.executable, str(root / "scripts/build.py")], check=True,
                       stdout=subprocess.PIPE)
        with tempfile.TemporaryDirectory() as tmp:
            git(tmp, "init", "-b", "main")
            command = [sys.executable, str(root / "dist/fourline.pyz"), "init",
                       "--profile", "dotnet", "--skills"]
            subprocess.run(command, cwd=tmp, check=True, stdout=subprocess.PIPE)
            for host in (".claude", ".agents"):
                for name, source in skill_files().items():
                    guide = Path(tmp) / host / "skills" / name / "SKILL.md"
                    self.assertEqual(guide.read_text(encoding="utf-8"), source)
