from contextlib import redirect_stdout
from io import StringIO
import os
import unittest
from pathlib import Path
from unittest.mock import patch

from fourline import engine, providers, workspace
from fourline.core import Problem, atomic, child_env, git, lock, read_json
from fourline.project import job_id, validate
from .support import EDIT, Repo


class Policy(Repo):
    def test_suspicious_names(self):
        for name in ("../escape", "/abs", "bad job", "-opt", "", "a" * 49, "con", "com1"):
            with self.subTest(name=name), self.assertRaises(Problem):
                job_id(name)
        for path in ("../x", "..\\x", ".GIT/config", "C:/bad", "/tmp/file", "a/.env",
                     ".github/workflows/build.yml", "x/.git", "a/.SSH/id_rsa",
                     "dir/../x", "key.pem", ".fourline/config.json", "src/nul.txt",
                     "file:stream", "a/.env.local", "a//b", "b/./a", "foo.", "foo "):
            self.assertFalse(workspace.allowed(path), path)

    def test_all_or_nothing_edits(self):
        job = self.create()
        root = Path(job["worktree"])
        for bad in ("ignored.txt", "infra/secret", "a/../outside", "deploy/prod.sh", ".git/config"):
            with self.subTest(bad=bad), self.assertRaises(Problem):
                workspace.apply(job, [EDIT, {"path": bad, "before": None, "after": "bad"}])
            self.assertEqual((root / "app.py").read_text(), "n = 1\n")
            workspace.verify(job)
        with self.assertRaises(Problem):
            workspace.apply(job, [dict(EDIT, before="missing")])
        with self.assertRaises(Problem):
            workspace.apply(job, [dict(EDIT, before=None)])

    def test_safe_new_source_and_literal_update(self):
        job = self.create()
        workspace.apply(job, [EDIT, {"path": "src/hello there.py", "before": None, "after": "v=1\n"},
                              {"path": "src/hello there.py", "before": "1", "after": "2"}])
        workspace.verify(job)
        self.assertEqual(workspace.changed(job), ["app.py", "src/hello there.py"])
        self.assertEqual(workspace.source(Path(job["worktree"]), "src/hello there.py"), "v=2\n")
        self.assertFalse((self.root / "src").exists())

    def test_symlinked_directory(self):
        link = self.root / "redirect"
        try:
            link.symlink_to(self.space, target_is_directory=True)
        except OSError:
            self.skipTest("Symlinks not available on this system")
        with self.assertRaisesRegex(Problem, "symlink"):
            workspace.safe_path(self.root, "redirect/data")

    def test_private_context_rejected(self):
        with self.assertRaises(Problem):
            engine.create(self.p, "leak", "Read secret", include=[".env"])
        self.assertEqual(self.p.list(), [])

    def test_init_keeps_earlier_files_and_skill(self):
        atomic(self.root / ".fourline/context.md", "rules for my project")
        atomic(self.root / ".agents/skills/fourline/SKILL.md", "custom skill")
        with redirect_stdout(StringIO()):
            self.p.init("node", "claude", True)
        self.assertEqual(self.p.snapshot()["context"], "rules for my project")
        self.assertEqual(self.p.snapshot()["provider"], "manual")
        self.assertIn("Fourline", (self.root / ".claude/skills/fourline/SKILL.md").read_text())
        self.assertEqual((self.root / ".agents/skills/fourline/SKILL.md").read_text(), "custom skill")

    def test_no_unknown_command_or_empty_checks(self):
        cfg = read_json(self.p.config)
        for changed in [dict(checks=[]), dict(checks=[[]]), dict(checks=["pytest"]),
                        dict(roleProviders={"review": "bad"}), dict(provider="nope"),
                        dict(command=[], provider="command"), dict(timeoutSeconds=0),
                        dict(maxRepairs=15), dict(shareFailureOutput="true")]:
            with self.subTest(changed=changed), self.assertRaises(Problem):
                validate({**cfg, **changed})

    def test_secret_env_filtered_for_checks(self):
        with patch.dict(os.environ, {"OPENAI_API_KEY": "key", "GH_TOKEN": "key",
                                     "AZURE_CONFIG_DIR": "dir", "SAMPLE_PASSWORD": "key",
                                     "ANTHROPIC_API_KEY": "key", "UNITTEST_OK": "yes"}):
            env = child_env()
            self.assertEqual(env["UNITTEST_OK"], "yes")
            for key in ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GH_TOKEN", "AZURE_CONFIG_DIR",
                        "SAMPLE_PASSWORD"]:
                self.assertNotIn(key, env)

    def test_pins_tracked_base_and_settings(self):
        atomic(self.root / "app.py", "n = 100\n")
        job = self.create()
        self.configure(checks=[["changed"]])
        self.assertEqual(job["config"]["checks"], [["{python}", "check.py"]])
        self.assertIn("n = 1", providers.prompt(job, "intake"))
        self.assertNotIn("n = 100", providers.prompt(job, "intake"))
        with self.assertRaises(Problem):
            self.create()
        self.assertEqual(git(self.root, "branch", "--show-current"), "main")

    def test_protect_existing_allows_additions_only(self):
        self.configure(protectExisting=["*.py"])
        job = self.create()
        with self.assertRaisesRegex(Problem, "Existing file protected"):
            workspace.apply(job, [EDIT])
        workspace.apply(job, [{"path": "tests/new.py", "before": None, "after": "test\n"}])
        workspace.apply(job, [{"path": "tests/new.py", "before": "test", "after": "change"}])
        self.assertEqual(workspace.changed(job), ["tests/new.py"])

    @unittest.skipIf(os.name == "nt", "POSIX flock descriptor lifetime")
    def test_release_lock_while_fork_holds_duplicate(self):
        import fcntl
        original = fcntl.flock
        copies = []

        def observe(handle, flags):
            original(handle, flags)
            if flags & fcntl.LOCK_EX:
                copies.append(os.dup(handle.fileno()))

        path = self.p.data / "example.lock"
        try:
            with patch.object(fcntl, "flock", side_effect=observe):
                with lock(path):
                    pass
            self.assertEqual(len(copies), 1)
            with lock(path):
                pass
        finally:
            for fd in copies:
                os.close(fd)
