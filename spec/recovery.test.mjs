import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { intake, json, offline, read, repo, write } from "./support.mjs";

const issue = { number: 12, state: "OPEN", title: "Increase n", body: "Set n to 2." };
const restart = ["refresh", "gh-12", "--supervised"];

function stop(t, replies = {}, maxTokens = 200) {
  const p = repo(t, {
    version: 2,
    provider: "openai",
    execution: { type: "docker", image: "fourline-test" },
    usage: { maxTokens },
  });
  p.git("remote", "add", "origin", "https://github.com/org/shop.git");
  Object.assign(p.env, { OPENAI_API_KEY: "test", OPENAI_MODEL: "example" });
  const data = {
    issue,
    replies: { ...json(p.responses), ...replies },
    usage: { input_tokens: 2, output_tokens: 1 },
    remoteBase: "f".repeat(40),
  };
  const trace = offline(p, data);
  const args = ["authorize", "--issue", "12", "--allow", "app.mjs", "--auto-pr"];
  const fingerprint = p.run(...args).match(/--confirm ([a-f0-9]{64})/)[1];
  p.run(...args, "--confirm", fingerprint);
  const error = p.fail("factory", "--issue", "12", "--mode", "autonomous", "--auto-pr");
  return { ...p, error, trace, set: (patch) => write(p.env.FIXTURE_DATA, { ...data, ...patch }) };
}

test("supervised takeover preserves staged work and restarts all four decisions locally", (t) => {
  const p = stop(t, { review: "invalid" });
  assert.match(p.error, /review requires a JSON object/);
  const old = p.job("gh-12");
  assert.ok(old.history.some((e) => e.approvalSource === "policy"));
  p.run("authorize", "--revoke", old.id);
  p.git("commit", "--allow-empty", "-m", "Updated base");
  p.set({ replies: json(p.responses) });
  const before = p.trace().length;
  assert.match(p.run(...restart), /gh-12-r2/);
  assert.deepEqual(
    p
      .trace()
      .slice(before)
      .map((e) => e.cmd),
    ["gh"],
  );
  const fresh = p.job("gh-12-r2");
  assert.equal(fresh.revises, old.id);
  assert.equal(fresh.base, p.git("rev-parse", "HEAD"));
  assert.equal(fresh.stage, "intake");
  assert.equal(fresh.mode, "supervised");
  assert.equal(fresh.policy, undefined);
  assert.equal(fresh.delivery, undefined);
  assert.deepEqual(
    fresh.history.map((e) => e.action),
    ["created"],
  );
  assert.deepEqual(fresh.include, old.include);
  assert.deepEqual(fresh.config, old.config);
  assert.match(read(join(fresh.worktree, "app.mjs")), /n = 1/);
  assert.match(read(join(old.worktree, "app.mjs")), /n = 2/);
  assert.equal(p.job(old.id).stage, "superseded");
  assert.equal(p.job(old.id).replacedBy, fresh.id);
  assert.match(p.fail("factory", "--resume", old.id), /replaced by gh-12-r2/);
  p.fail(...restart);
  p.fail("refresh", fresh.id, "--supervised");

  const active = JSON.parse(p.run("factory", "--issue", "12", "--json"));
  assert.equal(active.id, fresh.id);
  for (const step of ["story", "plan", "checks", "commit"]) {
    assert.equal(p.job(fresh.id).stage, "approve-" + step);
    p.run("approve", fresh.id, step);
  }
  assert.equal(p.job(fresh.id).stage, "committed");
  assert.ok(!p.trace().some((e) => e.cmd === "push" || e.args?.[0] === "pr"));
});

test("an unchanged issue paused for risk needs explicit takeover and a live open issue", (t) => {
  const p = stop(t, { intake: { ...intake, risk: "high" } });
  assert.match(p.error, /Only low-risk/);
  assert.match(p.fail("refresh", "gh-12"), /unchanged/);
  p.fail(...restart, "--auto-pr");
  p.set({ issue: { ...issue, state: "CLOSED" } });
  assert.match(p.fail(...restart), /closed/);
  p.set({ issue: { ...issue, title: "New requirements" } });
  assert.match(p.fail(...restart), /changed/);
  p.set({ ghError: true });
  assert.match(p.fail(...restart), /Issue unavailable/);
  assert.equal(p.job("gh-12").replacedBy, undefined);
  p.set({});
  p.run(...restart);
  assert.equal(p.job("gh-12-r2").mode, "supervised");
});

test("taking over a budget pause retains the original accounting", (t) => {
  const p = stop(t, {}, 3);
  assert.match(p.error, /Token limit reached/);
  p.run(...restart);
  assert.equal(JSON.parse(p.run("usage", "gh-12", "--json")).total.totalTokens, 3);
  assert.equal(JSON.parse(p.run("usage", "gh-12-r2", "--json")).total.totalTokens, 0);
});

test("a committed job awaiting publication cannot be taken over", (t) => {
  const p = stop(t);
  assert.equal(p.job("gh-12").stage, "committed");
  assert.match(p.fail(...restart), /uncommitted/);
  assert.equal(p.job("gh-12").replacedBy, undefined);
});
