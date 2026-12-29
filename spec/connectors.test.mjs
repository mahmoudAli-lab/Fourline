import assert from "node:assert/strict";
import { realpathSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import test from "node:test";
import { intake, pass, read, repo, write } from "./support.mjs";

function offline(p, data) {
  // Ensure even hosts with the real provider CLIs installed use the test doubles.
  for (const name of ["gh", "claude", "codex"]) {
    write(join(p.space, name + (process.platform === "win32" ? ".exe" : "")), "");
  }
  const fixture = new URL("./fixtures/offline.mjs", import.meta.url);
  Object.assign(p.env, {
    PATH: p.space + delimiter + p.env.PATH,
    NODE_OPTIONS: "--import=" + fixture.href,
    FIXTURE_TRACE: join(p.space, "calls.jsonl"),
    FIXTURE_DATA: join(p.space, "fixture.json"),
  });
  write(p.env.FIXTURE_TRACE, "");
  write(p.env.FIXTURE_DATA, data);
  return () =>
    read(p.env.FIXTURE_TRACE)
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
}

test("coding CLI adapters use restricted tools, stdin and the isolated worktree", (t) => {
  const p = repo(t, { roleProviders: { story: "claude" } });
  const calls = offline(p, {
    claude: { result: "AC1. n equals two.", total_cost_usd: 0.1 },
    codex: pass,
  });
  p.create("two", "--reviewer", "codex");
  const job = p.advance("run", "story", "plan", "checks");
  assert.equal(job.stage, "approve-commit");
  assert.equal(job.history.find((e) => e.action === "story").total_cost_usd, 0.1);
  const [story, review] = calls();
  assert.equal(story.cmd, "claude");
  assert.equal(story.args[story.args.indexOf("--tools") + 1], "Read,Glob,Grep");
  assert.ok(!story.args.includes("--dangerously-skip-permissions"));
  assert.match(story.input, /role: story/);
  assert.equal(realpathSync(story.cwd), realpathSync(job.worktree));
  assert.equal(review.cmd, "codex");
  assert.equal(review.args[0], "exec");
  assert.ok(review.args.includes("--ephemeral"));
  assert.equal(review.args[review.args.indexOf("--sandbox") + 1], "read-only");
  assert.equal(review.args.at(-1), "-");
  assert.match(review.input, /role: review/);
});

test("hosted providers fail before sending if model or API key is missing", (t) => {
  const p = repo(t, { provider: "openai" });
  const calls = offline(p, {});
  p.create();
  assert.match(p.fail("run", "two"), /OPENAI_API_KEY/);
  assert.deepEqual(calls(), []);
  assert.equal(p.job().stage, "intake");
});

for (const provider of ["openai", "anthropic"]) {
  test(provider + " uses the expected request contract and records token usage", (t) => {
    const p = repo(t, { provider, roleProviders: { story: "manual" } });
    const text = JSON.stringify(intake);
    const openai = provider === "openai";
    const response = openai
      ? {
          status: "completed",
          output: [
            { type: "reasoning" },
            { type: "message", content: [{ type: "output_text", text }] },
          ],
        }
      : { stop_reason: "end_turn", content: [{ type: "text", text }] };
    const calls = offline(p, {
      response: { ...response, usage: { input_tokens: 15, output_tokens: 5 } },
    });
    p.env[provider.toUpperCase() + "_API_KEY"] = "fixture-api-key";
    p.env[provider.toUpperCase() + "_MODEL"] = "example-model";
    p.create();
    const job = p.advance("run");
    assert.equal(job.waiting, "story");
    const event = job.history.find((e) => e.action === "intake");
    assert.deepEqual([event.input_tokens, event.output_tokens], [15, 5]);
    assert.equal(calls().length, 1);
    const [request] = calls();
    assert.equal(request.method, "POST");
    assert.ok(["error", "manual"].includes(request.redirect));
    assert.equal(request.body.model, "example-model");
    assert.doesNotMatch(JSON.stringify(request.body), /fixture-api-key/);
    assert.doesNotMatch(JSON.stringify(job), /fixture-api-key/);
    if (openai) {
      assert.equal(request.url, "https://api.openai.com/v1/responses");
      assert.equal(request.headers.authorization, "Bearer fixture-api-key");
      assert.equal(request.body.store, false);
      assert.match(request.body.input, /role: intake/);
    } else {
      assert.equal(request.url, "https://api.anthropic.com/v1/messages");
      assert.equal(request.headers["x-api-key"], "fixture-api-key");
      assert.equal(request.body.messages[0].role, "user");
      assert.match(request.body.messages[0].content, /role: intake/);
    }
  });
}

const issue = { number: 12, title: "Update n", state: "OPEN", body: "Do not auto-run this issue." };
const url = "https://github.com/org/shop/pull/42";

test("sync imports open issues once without running and rejects conflicting or closed issues", (t) => {
  const p = repo(t);
  const calls = offline(p, { issue });
  p.git("remote", "add", "origin", "git@github.com:org/shop.git");
  p.run("sync");
  p.run("sync", "--issue", "12");
  const jobs = JSON.parse(p.run("status", "--json"));
  assert.equal(jobs.length, 1);
  const job = p.job("gh-12");
  assert.equal(job.origin, "org/shop");
  assert.equal(job.issue, 12);
  assert.equal(job.stage, "intake");
  assert.deepEqual(job.outputs, {});
  assert.match(job.request, /Do not auto-run/);
  const [list, view] = calls();
  assert.ok(list.args.includes("factory"));
  assert.equal(list.args[list.args.indexOf("--repo") + 1], "org/shop");
  assert.equal(list.host, "github.com");
  assert.equal(list.disabled, "1");
  assert.deepEqual(view.args.slice(0, 3), ["issue", "view", "12"]);
  p.git("remote", "set-url", "origin", "https://github.com/org/other.git");
  p.fail("sync", "--issue", "12");
  write(p.env.FIXTURE_DATA, { issue: { ...issue, number: 13, state: "CLOSED" } });
  p.fail("sync", "--issue", "13");
  assert.deepEqual(JSON.parse(p.run("status", "--json")), jobs);
});

test("GitHub import refuses a different push destination or a non-GitHub origin", (t) => {
  const p = repo(t);
  const calls = offline(p, { issue });
  p.git("remote", "add", "origin", "https://github.com/org/shop.git");
  p.git("remote", "set-url", "--push", "origin", "git@github.com:org/other.git");
  p.fail("sync");
  p.git("remote", "set-url", "origin", "https://example.invalid/org/shop.git");
  p.fail("sync");
  assert.deepEqual(calls(), []);
});

test("only a reviewed local commit can be sent to a draft PR, once, without force", (t) => {
  const p = repo(t);
  const calls = offline(p, { url });
  p.git("remote", "add", "origin", "https://github.com/org/shop.git");
  p.create();
  p.fail("pr", "two");
  assert.deepEqual(calls(), []);
  const job = p.advance("run", "story", "plan", "checks", "commit");
  write(p.env.FIXTURE_DATA, {
    url,
    existing: [{ url, headRefOid: job.base, isCrossRepository: true }],
  });
  p.fail("pr", "two");
  assert.equal(p.job().stage, "committed");
  assert.equal(calls().length, 1);
  write(p.env.FIXTURE_DATA, { url });
  assert.equal(p.run("pr", "two").trim(), url);
  assert.equal(p.run("pr", "two").trim(), url);
  assert.equal(p.job().stage, "published");
  const pushes = calls().filter((c) => c.cmd === "push");
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0].args.slice(-3), [
    "push",
    "origin",
    job.commit + ":refs/heads/" + job.branch,
  ]);
  const creates = calls().filter((c) => c.cmd === "gh" && c.args[1] === "create");
  assert.equal(creates.length, 1);
  const args = creates[0].args;
  assert.ok(args.includes("--draft"));
  const bodyFlag = args.indexOf("--body-file");
  assert.ok(bodyFlag >= 0);
  // Git can expand the Windows short name of TEMP. Compare the file on disk.
  const actual = statSync(args[bodyFlag + 1], { bigint: true });
  const expected = statSync(p.file("pull-request.md"), { bigint: true });
  assert.equal(actual.dev, expected.dev);
  assert.equal(actual.ino, expected.ino);
});
