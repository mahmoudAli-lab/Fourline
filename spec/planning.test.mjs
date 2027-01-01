import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { offline, repo, write } from "./support.mjs";

const args = ["factory", "--mode", "plan-only"];
const preview = (p, ...opts) => JSON.parse(p.run(...args, ...opts, "--json"));
const state = (p) => ({
  head: p.git("rev-parse", "HEAD"),
  refs: p.git("show-ref"),
  trees: p.git("worktree", "list", "--porcelain"),
  index: readFileSync(join(p.root, ".git", "index")),
  staged: p.git("diff", "--cached"),
  unstaged: p.git("diff"),
  untracked: p.git("ls-files", "--others", "--exclude-standard"),
  jobs: existsSync(p.data),
});

test("plan-only previews committed files without init, a worktree, approvals or writes", (t) => {
  const p = repo(t);
  rmSync(join(p.root, ".fourline"), { recursive: true });
  const app = join(p.root, "app.mjs");
  write(app, "STAGED_PRIVATE_TEXT");
  p.git("add", "app.mjs");
  write(app, "DIRTY_PRIVATE_TEXT");
  const file = join(p.space, "brief with spaces.md");
  write(file, "Change the displayed total.");
  const before = state(p);
  const trace = offline(p, {});
  const include = ["--include", "app.mjs"];
  const first = preview(p, "--file", file, ...include);
  assert.equal(first.mode, "plan-only");
  assert.equal(first.base, before.head);
  assert.equal(first.story, "Change the displayed total.");
  assert.deepEqual(first.included, ["app.mjs"]);
  assert.ok(first.plan.length && first.criteria.length && first.checks.length);
  assert.deepEqual(preview(p, first.story, ...include), first);
  const manual = p.run(...args, "--file", file, ...include);
  assert.match(manual, /export const n = 1/);
  assert.doesNotMatch(manual, /PRIVATE_TEXT/);
  assert.doesNotMatch(JSON.stringify(first), /export const n|PRIVATE_TEXT/);
  assert.deepEqual(state(p), before);
  assert.equal(before.jobs, false);
  assert.deepEqual(trace(), []);
});

test("an open issue can be previewed before a separate supervised import", (t) => {
  const p = repo(t);
  p.git("remote", "add", "origin", "https://github.com/org/shop.git");
  const issue = { number: 12, title: "Set n to two", body: "- [ ] Return 2", state: "OPEN" };
  const trace = offline(p, { issue });
  const before = state(p);
  const result = preview(p, "--issue", "12");
  assert.equal(result.issue, 12);
  assert.match(result.story, /Set n to two/);
  assert.deepEqual(result.criteria, ["Return 2"]);
  assert.deepEqual(state(p), before);
  assert.deepEqual(
    trace().map((c) => [c.cmd, ...c.args.slice(0, 3)]),
    [["gh", "issue", "view", "12"]],
  );
  write(p.env.FIXTURE_DATA, { issue: { ...issue, state: "CLOSED" } });
  assert.match(p.fail(...args, "--issue", "12"), /open issue/);
  assert.deepEqual(state(p), before);
  write(p.env.FIXTURE_DATA, { issue });
  const active = JSON.parse(p.run("factory", "--issue", "12", "--json"));
  assert.equal(active.revision, result.revision);
  assert.equal(active.approval, "story");
  assert.equal(active.mode, "supervised");
});

test("planning never executes project tools or upgrades an existing job", (t) => {
  const p = repo(t, { provider: "claude" });
  const trace = offline(p, {});
  p.create();
  const saved = p.job();
  const before = state(p);
  assert.equal(preview(p, "A new task", "--id", "two").provider, "manual");
  for (const opts of [
    ["A", "--auto-pr"],
    ["A", "--auto-merge"],
    ["A", "--reviewer", "claude"],
    ["A", "--provider", "command"],
    ["A", "--provider", "claude"],
    ["A", "--provider", "codex"],
    ["A", "--issue", "42"],
    ["A", "--include", "../untracked"],
    ["A", "--include", ".fourline/config.json"],
    ["--issue", "42", "--id", "two"],
    ["--resume", "two"],
    ["A", "--file", "missing.md"],
  ])
    p.fail(...args, ...opts);
  assert.deepEqual(p.job(), saved);
  assert.deepEqual(state(p), before);
  assert.deepEqual(trace(), []);
});

test("direct API planning is explicit, bounded to selected context and respects budget limits", (t) => {
  const p = repo(t, { checks: [], provider: "openai" });
  const plan = {
    story: "Allow same-day bookings.",
    criteria: ["Equal dates are valid."],
    plan: ["Add a regression test."],
    questions: [],
  };
  const trace = offline(p, { replies: { plan } });
  const before = state(p);
  Object.assign(p.env, {
    OPENAI_API_KEY: "fake",
    OPENAI_MODEL: "fake",
    ANTHROPIC_API_KEY: "fake",
    ANTHROPIC_MODEL: "fake",
  });
  const request = "Permit equal dates.";
  assert.equal(preview(p, request).provider, "manual");
  assert.equal(trace().length, 0);
  for (const provider of ["openai", "anthropic"]) {
    const result = preview(p, request, "--provider", provider, "--include", "app.mjs");
    assert.equal(result.story, plan.story);
    assert.deepEqual(result.plan, plan.plan);
    const { body } = trace().at(-1);
    const prompt = body.input ?? body.messages[0].content;
    assert.match(prompt, /export const n = 1/);
    assert.doesNotMatch(prompt, /check\.mjs|responses\.json|\.fourline/);
  }
  assert.deepEqual(state(p), before);
  write(p.env.FIXTURE_DATA, { replies: { plan: "a private invalid response" } });
  const error = p.fail(...args, request, "--provider", "openai");
  assert.match(error, /Expected a JSON proposal/);
  assert.doesNotMatch(error, /private invalid/);
  p.configure({ protected: ["app.*"] });
  assert.match(
    p.fail(...args, request, "--provider", "openai", "--include", "app.mjs"),
    /safe tracked/,
  );
  assert.deepEqual(preview(p, "Inspect app.mjs").files, []);
  p.configure({ version: 2, usage: { maxTokens: 10 } });
  assert.match(p.fail(...args, request, "--provider", "openai"), /budgeted project/);
  assert.equal(trace().length, 3);
});
