import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { intake, json, offline, read, repo, write } from "./support.mjs";

const factory = (p, ...args) => JSON.parse(p.run("factory", ...args, "--json"));

test("one task reuses the worktree and stops at every approval before a local commit", (t) => {
  const p = repo(t);
  const task = "Private request to change n";
  const args = [task, "--include", "app.mjs", "--include", "check.mjs"];
  const start = factory(p, ...args);
  assert.match(start.id, /^task-[a-f0-9]{12}$/);
  assert.equal(start.mode, "supervised");
  assert.equal(start.delivery, "local");
  assert.equal(start.branch, "fourline/" + start.id);
  assert.equal(start.base, p.git("rev-parse", "HEAD"));
  assert.equal(start.revision.length, 64);
  assert.equal(start.approval, "story");
  assert.doesNotMatch(JSON.stringify(start), /Private request|AC1|app\.mjs|Change n/);
  const brief = join(p.space, "my task.md");
  write(brief, "  " + task + "\n");
  assert.deepEqual(factory(p, "--file", brief, "--mode", "supervised"), start);
  const inspect = () => factory(p, "--resume", start.id);
  for (const step of ["story", "plan", "checks", "commit"]) {
    const saved = p.job(start.id);
    const gate = inspect();
    assert.equal(gate.stage, "approve-" + step);
    assert.equal(gate.approval, step);
    assert.equal(gate.next, "fourline approve " + start.id + " " + step);
    assert.equal(gate.stopReason, "approval-required");
    assert.equal(gate.commit, null);
    assert.deepEqual(p.job(start.id), saved);
    p.run("approve", start.id, step);
  }
  const done = inspect();
  assert.equal(done.stopReason, "committed");
  assert.equal(done.approval, null);
  assert.equal(done.commit, p.git("rev-parse", start.branch));
  const approvals = p.job(start.id).history.filter((e) => e.action.startsWith("approved-"));
  assert.deepEqual(
    approvals.map((e) => e.approvalSource),
    ["cli", "cli", "cli", "cli"],
  );
  assert.equal(done.pr, null);
  assert.deepEqual(factory(p, ...args), done);
  assert.equal(JSON.parse(p.run("status", "--json")).length, 1);
  assert.equal(p.git("show", start.branch + ":app.mjs"), "export const n = 2;");
  assert.equal(read(join(p.root, "app.mjs")), "export const n = 1;\n");
});

test("a repaired patch requires a new decision before the checks run again", (t) => {
  const p = repo(
    t,
    {},
    {
      backend: {
        summary: "First attempt.",
        edits: [{ path: "app.mjs", before: "n = 1", after: "n = 3" }],
      },
      repair: { summary: "Fix n.", edits: [{ path: "app.mjs", before: "n = 3", after: "n = 2" }] },
    },
  );
  const args = ["Change n to two", "--id", "two"];
  factory(p, ...args);
  const original = p.advance("story", "plan");
  p.advance("checks");
  const revised = factory(p, ...args);
  assert.equal(revised.approval, "checks");
  assert.equal(revised.round, 2);
  assert.notEqual(revised.tree, original.tree);
  assert.equal(p.job().history.filter((e) => e.action === "checks").length, 1);
  p.fail("approve", "two", "commit");
  assert.equal(p.advance("checks").stage, "approve-commit");
});

test("manual file requests preserve pending replies and reject conflicting settings", (t) => {
  const p = repo(t);
  const brief = join(p.space, "request.md");
  write(brief, "Change n to two");
  const args = ["--file", brief, "--id", "two", "--provider", "manual"];
  const start = factory(p, ...args);
  assert.equal(start.stopReason, "manual-response");
  assert.equal(start.waiting, "intake");
  assert.equal(start.next, "fourline respond two reply.txt");
  const prompt = read(p.file("prompt.md"));
  assert.deepEqual(factory(p, "--resume", "two"), start);
  assert.equal(read(p.file("prompt.md")), prompt);
  p.respond(intake);
  assert.equal(factory(p, ...args).waiting, "story");
  p.respond("AC1. n equals two.");
  assert.match(
    p.run("factory", ...args),
    /supervised .*approval-required .*revision .*\n[\s\S]*fourline approve two story/,
  );
  for (const flags of [
    ["--provider", "command"],
    ["--auto-pr"],
    ["--include", "check.mjs"],
    ["--independent-review"],
  ]) {
    assert.match(
      p.fail("factory", "Change n to two", "--id", "two", ...flags),
      /differ from saved/,
    );
  }
  write(brief, "Completely unrelated request");
  assert.match(p.fail("factory", ...args), /different request/);
  assert.equal(p.job().stage, "approve-story");
});

test("legacy jobs stay supervised and unknown saved modes cannot run", (t) => {
  const p = repo(t);
  p.create();
  const old = p.job();
  delete old.mode;
  write(p.file("job.json"), old);
  const resumed = factory(p, "--resume", "two");
  assert.equal(resumed.mode, "supervised");
  assert.equal(resumed.approval, "story");
  assert.equal(p.job().mode, "supervised");
  write(p.file("job.json"), { ...p.job(), mode: "autonomous" });
  assert.match(p.fail("factory", "--resume", "two"), /Unsupported saved job mode/);
});

test("ambiguous requests, bulk flags and unsupported modes stop before any work", (t) => {
  const p = repo(t);
  const trace = offline(p, {});
  assert.match(p.run("factory", "--help"), /--mode supervised/);
  for (const args of [
    [],
    [" "],
    ["a", "b"],
    ["a", "--file", "missing.md"],
    ["a", "--issue", "1"],
    ["--issue", "1", "--issue", "2"],
    ["--issue", "0"],
    ["--issue", "1.5"],
    ["--issue", "1", "--id", "other"],
    ["--resume", "two", "--provider", "manual"],
    ["--resume", "two", "--auto-merge"],
    ["--resume", "two", "--issue", "1"],
    ["a", "--id", "gh-2-r2"],
    ["a", "--auto-pr", "--auto-merge"],
    ["--all"],
    ["a", "--mode", "autonomous"],
    ["a", "--mode", "unsupported"],
    ["a", "--mode", "plan-only", "--auto-pr"],
    ["a", "--mode", "autonomous", "--mode", "supervised"],
  ])
    p.fail("factory", ...args);
  assert.deepEqual(trace(), []);
  assert.deepEqual(JSON.parse(p.run("status", "--json")), []);
  assert.equal(p.git("branch", "--list", "fourline/*"), "");
});

test("a budget pause returns a useful next step without repeating a provider call", (t) => {
  const p = repo(t, { version: 2, provider: "claude", usage: { maxTokens: 1 } });
  const trace = offline(p, {
    replies: json(p.responses),
    usage: { input_tokens: 1, output_tokens: 1 },
  });
  const stopped = p.fail("factory", "Change n", "--id", "two", "--json");
  assert.match(stopped, /"stopReason":\s*"budget-paused"/);
  assert.match(stopped, /fourline usage two/);
  p.fail("factory", "--resume", "two", "--json");
  assert.equal(trace().length, 1);
  p.run("budget", "two", "--tokens", "20");
  assert.equal(factory(p, "--resume", "two").approval, "story");
  assert.equal(trace().length, 2);
});
