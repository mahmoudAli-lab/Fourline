import io
import json
import os
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from fourline import engine, github, providers
from fourline.core import Problem, dump, git
from .support import Repo


class Contracts(unittest.TestCase):
    def test_structured_responses(self):
        self.assertEqual(providers.parse("review", "\x60\x60\x60json\n" +
                         '{"verdict":"pass","summary":"Fine"}' + "\n\x60\x60\x60")["verdict"], "pass")
        for role, value in (("story", ""), ("plan", " "), ("review", "PASS"),
                            ("tests", '{"summary":"yes","edits":42}'),
                            ("intake", '{"decision":"accept","summary":"yes"}'),
                            ("security", '{"verdict":"go","summary":"yes"}')):
            with self.subTest(role=role), self.assertRaises(Problem):
                providers.parse(role, value)

    def test_coding_cli_flags(self):
        args = providers.invocation("codex", {})
        self.assertIn("read-only", args)
        self.assertIn("--ephemeral", args)
        self.assertEqual(args[-1], "-")
        args = providers.invocation("claude", {})
        self.assertEqual(args[args.index("--tools") + 1], "Read,Glob,Grep")
        self.assertNotIn("--dangerously-skip-permissions", args)

    @patch("fourline.providers.urllib.request.build_opener")
    def test_hosted_request_and_response_contracts(self, build):
        for provider in ("openai", "anthropic"):
            envelope = ({"status": "completed", "output": [{"type": "reasoning"},
                         {"type": "message", "content": [{"type": "output_text", "text": "OK"}]}]}
                        if provider == "openai" else
                        {"content": [{"type": "text", "text": "OK"}], "stop_reason": "end_turn"})
            envelope["usage"] = {"input_tokens": 15, "output_tokens": 5}
            build.return_value.open.return_value = io.BytesIO(dump(envelope).encode())
            env = {provider.upper() + "_MODEL": "example", provider.upper() + "_API_KEY": "dummy"}
            with patch.dict(os.environ, env, clear=True):
                text, usage = providers.api_request(provider, "task", 35)
            self.assertEqual((text, usage["output_tokens"]), ("OK", 5))
            req = build.return_value.open.call_args.args[0]
            self.assertEqual(req.full_url, providers.API[provider])
            self.assertNotIn(b"dummy", req.data)
            if provider == "openai":
                self.assertFalse(json.loads(req.data)["store"])
            else:
                self.assertEqual(json.loads(req.data)["messages"][0]["content"], "task")

    def test_no_key(self):
        with patch.dict(os.environ, {}, clear=True), self.assertRaisesRegex(Problem, "OPENAI_API_KEY"):
            providers.api_request("openai", "task", 1)


class Integrations(Repo):
    @patch("fourline.providers.execute")
    def test_real_runner_calls_cli_adapter(self, run):
        job = self.create(provider="claude", reviewer="codex")
        self.assertEqual(providers.provider_for(job, "review"), "codex")
        run.return_value = subprocess.CompletedProcess([], 0, '{"result":"AC1","total_cost_usd":0.1}', "")
        self.assertEqual(providers.invoke(job, "story", "story prompt")[0], "AC1")
        self.assertEqual(run.call_args.kwargs["stdin"], "story prompt")
        self.assertEqual(run.call_args.args[1], Path(job["worktree"]))
        run.return_value = subprocess.CompletedProcess([], 0, "OK", "")
        self.assertEqual(providers.invoke(job, "review", "review prompt")[0], "OK")
        self.assertEqual(run.call_args.args[0][:2], ["codex", "exec"])

    @patch("fourline.github.gh")
    def test_import_is_idempotent_and_does_not_run(self, gh):
        git(self.root, "remote", "add", "origin", "git@github.com:org/shop.git")
        gh.return_value = dump([{"number": 12, "title": "Task", "state": "OPEN", "body": "Info"}])
        for _ in range(2):
            job = github.sync(self.p)[0]
            self.assertEqual(job["stage"], "intake")
            self.assertEqual(job["id"], "gh-12")
            self.assertEqual(job["origin"], "org/shop")
        self.assertEqual(len(self.p.list()), 1)
        self.assertIn("factory", gh.call_args.args)

    def test_refuse_different_push_destination(self):
        git(self.root, "remote", "add", "origin", "https://github.com/org/shop.git")
        git(self.root, "remote", "set-url", "--push", "origin", "git@github.com:org/other.git")
        with self.assertRaises(Problem):
            github.origin(self.root)

    def test_never_publish_unapproved_or_push_twice(self):
        git(self.root, "remote", "add", "origin", "https://github.com/org/shop.git")
        self.create()
        with self.assertRaises(Problem):
            github.publish(self.p, "two")
        self.advance(None, "story", "plan", "checks", "commit")
        calls = []
        def mockgit(root, *args):
            if args[0] == "push":
                calls.append(args)
                return ""
            return git(root, *args)
        url = "https://github.com/org/shop/pull/42"
        with patch("fourline.github.git", side_effect=mockgit), \
                patch("fourline.github.gh", side_effect=["[]", url]) as gh:
            self.assertEqual(github.publish(self.p, "two"), url)
            self.assertEqual(github.publish(self.p, "two"), url)
            self.assertIn("--draft", gh.call_args.args)
            self.assertIn("--body-file", gh.call_args.args)
            self.assertEqual(len(calls), 1)
            self.assertNotIn("--force", calls[0])
