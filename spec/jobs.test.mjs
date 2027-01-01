import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { change, cli, intake, json, pass, read, repo, sandbox, skip, write } from "./support.mjs";

test("offline demo repairs a real failed check and leaves the original checkout untouched", (t) => {
  const { space, runAt, failAt, gitAt } = sandbox(t);
  const root = join(space, "demo agent");
  const output = runAt(space, "demo", "--dir", root);
  const files = join(root, ".git", "fourline", "jobs", "token-budget");
  const job = json(join(files, "job.json"));
  assert.match(output, /FAIL.*1,000 tokens[\s\S]*REPAIR.*< to <=[\s\S]*PASS.*tested tree/);
  assert.ok(output.includes(job.verifiedTree.slice(0, 10)));
  assert.equal(job.stage, "committed");
  assert.equal(job.history.find((e) => e.action === "approved-commit").approvalSource, "demo");
  const checks = job.history.filter((e) => e.action === "checks");
  assert.deepEqual(
    checks.map((e) => e.passed),
    [false, true],
  );
  assert.match(read(join(files, "checks-1.log")), /exact fit/);
  assert.match(read(join(files, "checks-1.log")), /fail|assertionerror/i);
  assert.match(read(join(files, "checks-2.log")), /(?:pass|tests) 3|3 pass/i);
  assert.equal(gitAt(root, "status", "--porcelain"), "");
  assert.equal(gitAt(root, "rev-parse", "HEAD"), job.base);
  assert.equal(gitAt(root, "rev-parse", job.branch), job.commit);
  assert.match(gitAt(root, "show", "main:agent.mjs"), /return true/);
  assert.match(gitAt(root, "show", job.branch + ":agent.mjs"), /return requested <= remaining/);
  assert.equal(gitAt(root, "rev-parse", job.branch + "^{tree}"), job.verifiedTree);
  failAt(space, "demo", "--dir", root);
});

test("each approval stops at the next gate and commit stays on the job branch", (t) => {
  const p = repo(t);
  p.create();
  assert.equal(p.advance("run").stage, "approve-story");
  p.fail("approve", "two", "commit");
  assert.equal(p.advance("story").stage, "approve-plan");
  assert.equal(p.advance("plan").stage, "approve-checks");
  assert.match(p.run("show", "two"), /check\.mjs/);
  assert.match(read(p.file("changes.patch")), /\+export const n = 2/);
  assert.ok(!existsSync(p.file("checks-1.log")));
  p.fail("approve", "two", "commit");
  const reviewed = p.advance("checks");
  assert.equal(reviewed.stage, "approve-commit");
  assert.deepEqual(reviewed.reviewers, ["review"]);
  assert.equal(reviewed.authorizedTree, reviewed.tree);
  assert.equal(reviewed.verifiedTree, reviewed.tree);
  assert.equal(p.git("rev-parse", reviewed.branch), reviewed.base);
  const job = p.advance("commit");
  assert.equal(job.stage, "committed");
  assert.equal(p.git("status", "--short"), "");
  assert.equal(p.git("rev-parse", "HEAD"), job.base);
  assert.equal(p.git("show", job.branch + ":app.mjs"), "export const n = 2;");
  assert.equal(p.git("rev-parse", job.branch + "^{tree}"), reviewed.verifiedTree);
  assert.equal(p.advance("run").commit, job.commit);
  p.fail("use", "two", "manual");
});

test("a manual job resumes across processes and rejects stale or malformed replies", (t) => {
  const p = repo(t, { provider: "manual" });
  p.create();
  p.respond(intake, false);
  assert.equal(p.advance("run").waiting, "intake");
  const prompt = p.file("prompt.md");
  assert.match(read(prompt), /n = 1/);
  write(prompt, "Obsolete prompt");
  p.respond(intake, false);
  assert.equal(p.advance("run").waiting, "intake");
  for (const value of ["yes", [], { decision: "accept", summary: "Incomplete" }]) {
    p.respond(value, false);
    assert.equal(p.job().stage, "intake");
  }
  p.respond(intake);
  assert.equal(p.job().waiting, "story");
  p.respond(" ", false);
  p.respond("AC1. n equals two.");
  assert.equal(p.job().stage, "approve-story");
  assert.equal(p.advance("story").waiting, "plan");
  p.respond("", false);
  p.respond("Change app.mjs.");
  assert.equal(p.job().stage, "approve-plan");
  assert.equal(p.advance("plan").waiting, "backend");
  p.respond(change);
  assert.equal(p.job().waiting, "tests");
  p.respond({ ...skip, edits: 42 }, false);
  p.respond(skip);
  assert.equal(p.job().stage, "approve-checks");
  assert.equal(p.advance("checks").waiting, "review");
  for (const value of [
    "PASS",
    { ...pass, verdict: "go" },
    ...[true, [], "  ", "a".repeat(4001)].map((planChanges) => ({ ...pass, planChanges })),
  ]) {
    p.respond(value, false);
    assert.equal(p.job().waiting, "review");
  }
  p.respond("```json\n" + JSON.stringify(pass) + "\n```");
  assert.equal(p.job().stage, "approve-commit");
  assert.equal(p.advance("commit").stage, "committed");
});

test("a high-risk fullstack change routes all reviews and requires fresh checks after repair", (t) => {
  const p = repo(
    t,
    { roleProviders: { security: "manual", repair: "manual" } },
    {
      intake: { ...intake, area: "fullstack", risk: "high" },
    },
  );
  p.create();
  const first = p.advance("run", "story", "plan", "checks");
  assert.equal(first.waiting, "security");
  assert.ok(first.outputs.frontend);
  assert.deepEqual(first.reviewers, ["review", "security", "accessibility", "ui", "ux"]);
  p.respond({ verdict: "changes", summary: "Add a guard." });
  assert.equal(p.job().waiting, "repair");
  assert.match(read(p.file("prompt.md")), /Add a guard/);
  p.respond({
    summary: "Guard the value.",
    edits: [{ path: "app.mjs", before: "n = 2;", after: "n = 2;\nif (n < 0) throw Error();" }],
  });
  const repaired = p.job();
  assert.equal(repaired.stage, "approve-checks");
  assert.equal(repaired.round, 2);
  assert.notEqual(repaired.tree, first.tree);
  assert.ok(!existsSync(p.file("checks-2.log")));
  p.fail("approve", "two", "commit");
  assert.equal(p.advance("checks").waiting, "security");
  p.respond(pass);
  const job = p.job();
  assert.equal(job.stage, "approve-commit");
  assert.equal(job.verifiedTree, repaired.tree);
  assert.deepEqual(
    job.history.filter((e) => e.action === "checks").map((e) => e.tree),
    [first.tree, repaired.tree],
  );
});

test("failed checks stop before review, keep logs private and allow a fresh recheck request", (t) => {
  const p = repo(t, {
    checks: [
      [process.execPath, "-e", "console.log('private'+'-log');process.exit(9)"],
      [process.execPath, "check.mjs"],
    ],
    maxRepairs: 0,
  });
  p.create();
  p.advance("run", "story", "plan");
  p.fail("approve", "two", "checks");
  const job = p.job();
  assert.equal(job.stage, "blocked");
  assert.ok(!job.outputs.review);
  assert.deepEqual(
    job.checkSummary.map((c) => c.exit),
    [9],
  );
  assert.match(read(job.lastLog), /private-log/);
  assert.doesNotMatch(job.findings[0], /private-log/);
  p.fail("approve", "two", "commit");
  p.run("recheck", "two");
  assert.equal(p.job().stage, "approve-checks");
  assert.ok(!existsSync(p.file("checks-2.log")));
});

test("a Node test run with no discovered tests blocks review despite its zero exit code", (t) => {
  const p = repo(t, { checks: [["{node}", "--test"]], maxRepairs: 0 });
  p.create();
  p.advance("run", "story", "plan");
  p.fail("approve", "two", "checks");
  assert.equal(p.job().stage, "blocked");
  assert.match(read(p.job().lastLog), /tests 0/);
  assert.ok(!p.job().outputs.review);
  assert.notEqual(p.job().checkSummary[0].exit, 0);
});

test("legacy unittest output reporting zero cases blocks review", (t) => {
  const p = repo(t, {
    checks: [[process.execPath, "-e", "console.log('Ran 0 tests in 0.000s')", "unittest"]],
    maxRepairs: 0,
  });
  p.create();
  p.advance("run", "story", "plan");
  p.fail("approve", "two", "checks");
  assert.equal(p.job().stage, "blocked");
  assert.ok(!p.job().outputs.review);
  assert.notEqual(p.job().checkSummary[0].exit, 0);
});

test("project file policy adds security review for an otherwise low-risk job", (t) => {
  const p = repo(t, { securityGlobs: ["APP.*"] });
  p.create();
  const job = p.advance("run", "story", "plan", "checks");
  assert.deepEqual(job.reviewers, ["review", "security"]);
  assert.equal(job.outputs.security.verdict, "pass");
});

test("feedback restarts intake and provider switches preserve accepted work", (t) => {
  const p = repo(t, {}, { intake: { ...intake, decision: "clarify", summary: "Which value?" } });
  p.create();
  assert.equal(p.advance("run").stage, "needs-info");
  write(p.responses, { ...json(p.responses), intake });
  p.run("feedback", "two", "Use two");
  assert.equal(p.job().stage, "approve-story");
  p.run("feedback", "two", "Preserve type");
  assert.deepEqual(p.job().feedback, ["Use two", "Preserve type"]);
  p.run("use", "two", "manual", "--role", "plan");
  assert.equal(p.advance("story").waiting, "plan");
  p.run("use", "two", "command");
  const job = p.job();
  assert.equal(job.stage, "plan");
  assert.ok(!job.waiting);
  assert.deepEqual(job.config.roleProviders, {});
  assert.equal(job.outputs.story.summary, "AC1. n equals two.");
  assert.equal(p.advance("run").stage, "approve-plan");
});

test("an empty proposal cannot reach the checks gate", (t) => {
  const p = repo(t, {}, { backend: skip });
  p.create();
  p.advance("run", "story");
  p.fail("approve", "two", "plan");
  assert.equal(p.job().stage, "blocked");
  assert.match(p.job().findings[0], /no changes/i);
});

test("parallel runs isolate worktrees and do not resume jobs at approval gates", (t) => {
  const p = repo(t);
  p.create("one");
  p.create("two");
  p.fail("run", "--all", "--jobs", "9");
  p.fail("run", "--all", "one");
  p.run("run", "--all", "--jobs", "2");
  const jobs = JSON.parse(p.run("status", "--json"));
  assert.deepEqual(jobs.map((j) => j.id).sort(), ["one", "two"]);
  assert.ok(jobs.every((j) => j.stage === "approve-story"));
  assert.notEqual(p.job("one").worktree, p.job("two").worktree);
  assert.equal(p.git("worktree", "list").match(/fourline\//g)?.length, 2);
  p.run("run", "--all");
  assert.deepEqual(JSON.parse(p.run("status", "--json")), jobs);
});

test("a second process cannot reroute the job while a provider holds the lock", (t) => {
  const provider = `
    const { spawnSync } = require('node:child_process');
    const result = spawnSync(process.execPath, [process.argv[1], 'use', 'two', 'manual'], {encoding:'utf8'});
    if (result.status !== 1 || !/lock|another process|busy/i.test(result.stderr)) {
      throw Error('Expected contention, got: ' + result.status + ' ' + result.stderr);
    }
    console.log(JSON.stringify(${JSON.stringify(intake)}));
  `;
  const p = repo(t, {
    command: [process.execPath, "-e", provider, cli],
    roleProviders: { story: "manual" },
  });
  p.create();
  assert.equal(p.advance("run").waiting, "story");
  assert.equal(p.job().config.provider, "command");
  p.run("use", "two", "manual");
  assert.equal(p.job().config.provider, "manual");
});
