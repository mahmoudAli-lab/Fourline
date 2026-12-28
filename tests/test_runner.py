from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import tempfile
import unittest

from fourline import dashboard, demo, engine
from fourline.core import Problem, atomic, dump, git, lock
from fourline.project import Project
from .support import CHANGE, INTAKE, PASS, SKIP, Repo, reply


class DemoTests(unittest.TestCase):
    def test_from_red_to_green(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(StringIO()):
            p, job = demo.run(Path(tmp) / "shop")
            self.assertEqual(job["stage"], "committed")
            gates = [e["passed"] for e in job["history"] if e["action"] == "checks"]
            self.assertEqual(gates, [False, True])
            self.assertIn("FAIL", (p.files(job["id"]) / "checks-1.log").read_text())
            self.assertIn("Ran 3 tests", (p.files(job["id"]) / "checks-2.log").read_text())
            self.assertEqual(git(p.root, "status", "--porcelain"), "")
            self.assertEqual(git(p.root, "rev-parse", "HEAD"), job["base"])
            self.assertIn("test_exact", git(p.root, "show", f"{job['branch']}:test_shipping.py"))
            with self.assertRaises(Problem):
                demo.run(p.root)


class Pipeline(Repo):
    def test_end_to_end_and_stops(self):
        self.create()
        job = self.advance(None)
        self.assertEqual(job["stage"], "approve-story")
        with self.assertRaises(Problem):
            self.advance("commit")
        self.assertEqual(self.advance("story")["stage"], "approve-plan")
        self.assertEqual(self.advance("plan")["stage"], "approve-checks")
        self.assertFalse((self.p.files("two") / "checks-1.log").exists())
        self.assertEqual(self.advance("checks")["stage"], "approve-commit")
        job = self.advance("commit")
        self.assertEqual(git(self.root, "status", "--short"), "")
        self.assertEqual(git(self.root, "show", job["branch"] + ":app.py"), "n = 2")
        self.assertEqual(job["verifiedTree"], job["tree"])
        self.assertEqual(job["reviewers"], ["review"])
        self.assertEqual(self.advance(None)["commit"], job["commit"])

    def test_approval_is_specific_to_proposed_tree(self):
        self.create()
        job = self.advance(None, "story", "plan", "checks")
        wt = Path(job["worktree"])
        atomic(wt / "app.py", "n = 3\n")
        for staged in (False, True):
            if staged:
                git(wt, "add", "app.py")
            with self.assertRaisesRegex(Problem, "changed outside"):
                self.advance("commit")
        self.assertEqual(git(wt, "rev-parse", "HEAD"), job["base"])

    def test_manual_from_another_process_and_malformed_reply(self):
        self.create()
        job = engine.operate(self.p, "two")
        self.assertEqual(job["waiting"], "intake")
        prompt = (self.p.files("two") / "prompt.md").read_text()
        self.assertIn("n = 1", prompt)
        with self.assertRaises(Problem):
            engine.operate(self.p, "two", response="yes")
        self.assertEqual(self.p.read("two")["stage"], "intake")
        for response, step, stage in [(dump(INTAKE), None, "story"), ("User story", None, "approve-story"),
                                      (None, "story", "plan"), ("My plan", None, "approve-plan"),
                                      (None, "plan", "backend"), (dump(CHANGE), None, "tests"),
                                      (dump(SKIP), None, "approve-checks"), (None, "checks", "review"),
                                      (dump(PASS), None, "approve-commit"), (None, "commit", "committed")]:
            job = engine.operate(Project(self.root), "two", step=step, response=response)
            self.assertEqual(job["stage"], stage)
        self.assertIn("n = 2", (self.p.files("two") / "changes.patch").read_text())

    def test_dynamic_routing_and_review_retry(self):
        self.create()
        def stack(job, role, message):
            if role == "intake":
                return dump(dict(INTAKE, area="fullstack", risk="high")), {}
            if role == "security" and job["round"] == 1:
                return dump({"verdict": "changes", "summary": "Add the missing guard."}), {}
            if role == "repair":
                self.assertIn("missing guard", message)
                return dump({"summary": "Add a guard",
                             "edits": [{"path": "app.py", "before": "n = 2",
                                        "after": "n = 2\nassert n > 0"}]}), {}
            return reply(job, role, message)
        job = self.advance(None, "story", "plan", "checks", invoke=stack)
        self.assertEqual(job["stage"], "approve-checks")
        self.assertEqual(job["round"], 2)
        self.assertIn("frontend", job["outputs"])
        self.assertEqual(job["reviewers"], ["review", "security", "accessibility"])
        job = self.advance("checks", invoke=stack)
        self.assertEqual(job["stage"], "approve-commit")
        self.assertEqual(len([s for s in job["history"] if s["action"] == "checks"]), 2)

    def test_failing_gate_stops_and_never_asks_reviewer(self):
        self.configure(checks=[["{python}", "-c", "print('private-log');exit(9)"]], maxRepairs=0)
        self.create()
        job = self.advance(None, "story", "plan", "checks")
        self.assertEqual(job["stage"], "blocked")
        self.assertNotIn("review", job["outputs"])
        self.assertNotIn("private-log", job["findings"][0].split("exited")[-1])
        self.assertEqual(job["checkSummary"][0]["exit"], 9)
        with self.assertRaises(Problem):
            self.advance("commit")
        self.assertEqual(engine.operate(self.p, "two", recheck=True)["stage"], "approve-checks")

    def test_zero_discovered_tests_blocks(self):
        self.configure(checks=[["{python}", "-m", "unittest", "discover"]], maxRepairs=0)
        self.create()
        job = self.advance(None, "story", "plan", "checks")
        self.assertEqual(job["stage"], "blocked")
        self.assertIn("No unittest", Path(job["lastLog"]).read_text())

    def test_check_modified_tracked_files(self):
        self.configure(checks=[["{python}", "-c", "open('app.py','w').write('drift')"]])
        self.create()
        with self.assertRaisesRegex(Problem, "changed outside"):
            self.advance(None, "story", "plan", "checks")
        self.assertNotIn("verifiedTree", self.p.read("two"))

    def test_clarify_and_feedback(self):
        self.create()
        def unclear(job, role, message):
            return dump(dict(INTAKE, decision="clarify", summary="Which threshold?")), {}
        self.assertEqual(self.advance(None, invoke=unclear)["stage"], "needs-info")
        job = engine.operate(self.p, "two", note="Use two", invoke=reply)
        self.assertEqual(job["stage"], "approve-story")
        self.assertEqual(job["feedback"], ["Use two"])
        job = engine.operate(self.p, "two", note="Preserve type", invoke=reply)
        self.assertEqual(job["feedback"][-1], "Preserve type")

    def test_no_changes_blocks(self):
        self.create()
        def no_edit(job, role, message):
            return (dump(SKIP), {}) if role == "backend" else reply(job, role, message)
        job = self.advance(None, "story", "plan", invoke=no_edit)
        self.assertEqual(job["stage"], "blocked")
        self.assertIn("No changes", job["findings"][0])

    def test_multiple_worktrees_and_lock(self):
        for name in ("a", "b"):
            self.create(name)
        with ThreadPoolExecutor(2) as pool:
            jobs = list(pool.map(lambda name: self.advance(None, "story", "plan", name=name), ("a", "b")))
        self.assertNotEqual(jobs[0]["worktree"], jobs[1]["worktree"])
        with lock(self.p.data / "a.lock"), self.assertRaises(Problem):
            engine.operate(self.p, "a")
        self.assertEqual(git(self.root, "worktree", "list").count("fourline/"), 2)

    def test_cli_custom_command(self):
        provider = self.space / "provider.py"
        atomic(provider, "import sys, json\nmessage = sys.stdin.read()\n"
                         "print(json.dumps(" + repr(INTAKE) + ") if 'role: intake' in message else 'AC1')\n")
        self.configure(provider="command", command=["{python}", str(provider)])
        self.create()
        self.assertEqual(engine.operate(self.p, "two")["stage"], "approve-story")

    def test_board_safe_embedding(self):
        task = "</script><script>alert(1)</script>"
        engine.create(self.p, "demo", task + "\nhidden second line")
        html = dashboard.render(self.p).read_text(encoding="utf-8")
        self.assertNotIn(task, html)
        self.assertNotIn("hidden second line", html)
        self.assertIn("\\u003c/script", html)
        self.assertNotIn("__FOURLINE_DATA__", html)
        self.assertNotIn("innerHTML", html)

    def test_change_provider_for_an_in_progress_job(self):
        self.create(provider="codex")
        job = self.advance(None)
        self.assertEqual(job["stage"], "approve-story")
        engine.switch(self.p, "two", "manual", "plan")
        job = engine.operate(self.p, "two", step="story")
        self.assertEqual(job["waiting"], "plan")
        job = engine.switch(self.p, "two", "claude")
        self.assertEqual(job["stage"], "plan")
        self.assertNotIn("waiting", job)
        self.assertEqual(job["config"]["provider"], "claude")
        self.assertEqual(job["config"]["roleProviders"], {})
        self.assertEqual(job["outputs"]["story"]["summary"], "AC1. n equals two.")

    def test_file_policy_adds_security_even_if_assessed_low(self):
        self.configure(securityGlobs=["app.py"])
        self.create()
        job = self.advance(None, "story", "plan", "checks")
        self.assertEqual(job["reviewers"], ["review", "security"])
