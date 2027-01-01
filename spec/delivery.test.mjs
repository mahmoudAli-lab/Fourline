import assert from "node:assert/strict";
import test from "node:test";
import { ciReady } from "../dist/delivery.js";
import { intake, offline, read, repo, write } from "./support.mjs";

const url = "https://github.com/org/shop/pull/42";
const issue = { number: 12, state: "OPEN", title: "Increase n", body: "n should be 2" };
function setup(t, overrides = {}, settings = {}, replies = {}) {
  const p = repo(t, settings, replies);
  p.git("remote", "add", "origin", "https://github.com/org/shop.git");
  const data = { url, issue, pull: {}, remoteBase: p.git("rev-parse", "HEAD"), ...overrides };
  const trace = offline(p, data);
  const calls = (action) =>
    trace().filter((c) => c.cmd === action || c.args.slice(0, 2).join(" ") === action);
  return {
    ...p,
    data,
    calls,
    set: (updates) => write(p.env.FIXTURE_DATA, { ...data, ...updates }),
  };
}

test("delivery is opt-in per job, never enabled by project settings or a later sync", (t) => {
  const p = setup(t);
  p.fail("new", "test", "change", "--auto-merge", "--auto-pr");
  p.run("sync", "--issue", "12");
  assert.match(p.fail("sync", "--issue", "12", "--auto-merge"), /cannot change/);
  assert.equal(p.job("gh-12").delivery, undefined);
  p.configure({ autoMerge: true });
  assert.match(p.fail("doctor"), /cannot enable publishing/);
  assert.equal(p.calls("push").length, 0);
});

test("draft delivery pushes exactly the approved commit and stops at one draft", (t) => {
  const p = setup(t);
  p.create("two", "--auto-pr");
  p.advance("run", "story", "plan", "checks");
  assert.match(p.run("show", "two"), /push and open a draft PR/);
  assert.equal(p.calls("push").length, 0);
  const job = p.advance("commit", "run");
  assert.equal(job.delivery.status, "draft");
  assert.equal(job.pr, url);
  assert.equal(p.calls("push").length, 1);
  assert.equal(p.calls("push")[0].args.at(-1), job.commit + ":refs/heads/fourline/two");
  assert.equal(p.calls("pr create").length, 1);
  assert.ok(p.calls("pr create")[0].args.includes("--draft"));
  assert.equal(p.calls("pr ready").length, 0);
  assert.equal(p.calls("pr merge").length, 0);
});

test("automatic delivery never pushes local base commits absent from the target", (t) => {
  const p = setup(t, { remoteBase: "b".repeat(40) });
  p.create("two", "--auto-merge");
  p.advance("run", "story", "plan", "checks");
  assert.match(p.fail("approve", "two", "commit"), /Remote base differs/);
  assert.equal(p.job().stage, "committed");
  assert.equal(p.calls("push").length, 0);
  const original = p.job().commit;
  p.set({ remoteBase: p.job().base });
  p.run("run", "two");
  assert.equal(p.job().commit, original);
  assert.equal(p.job().delivery.status, "merged");
});

test("one approved issue leads to a draft, ready PR, fresh gate and pinned squash merge", (t) => {
  const p = setup(t, { pull: { headRefName: "fourline/gh-12" } });
  p.run("sync", "--issue", "12", "--auto-merge");
  const id = "gh-12";
  p.run("run", id);
  for (const step of ["story", "plan", "checks", "commit"]) p.run("approve", id, step);
  const job = p.job(id);
  assert.equal(job.delivery.status, "merged");
  assert.equal(p.calls("pr ready").length, 1);
  const merge = p.calls("pr merge");
  assert.equal(merge.length, 1);
  assert.deepEqual(merge[0].args, [
    "pr",
    "merge",
    "42",
    "--squash",
    "--match-head-commit",
    job.commit,
    "--repo",
    "org/shop",
  ]);
  assert.match(read(p.file("pull-request.md", id)), /Closes #12/);
  assert.equal(p.git("rev-parse", "HEAD"), job.base);
  assert.match(read(p.file("premerge-1.log", id)), /exit=0/);
  assert.equal(job.history.find((e) => e.action === "premerge-checks").passed, true);
  p.run("run", id);
  assert.equal(p.calls("pr merge").length, 1);
  assert.equal(JSON.parse(p.run("status", "--json"))[0].delivery.status, "merged");
});

test("pending CI can be resumed on the same PR without duplicating a push or merge", (t) => {
  const p = setup(t, { pull: { statusCheckRollup: [] } }, { timeoutSeconds: 3 });
  p.create("two", "--auto-merge");
  const job = p.advance("run", "story", "plan", "checks", "commit");
  assert.equal(job.delivery.status, "checking");
  assert.equal(p.calls("pr merge").length, 0);
  p.set({ pull: { isDraft: false } });
  p.run("run", "--all", "--jobs", "2");
  assert.equal(p.calls("pr merge").length, 0);
  p.advance("run", "run");
  assert.equal(p.job().delivery.status, "merged");
  for (const action of ["push", "pr create", "pr ready", "pr merge"])
    assert.equal(p.calls(action).length, 1);
});

for (const [label, pull] of [
  ["a changed base", { baseRefOid: "f".repeat(40) }],
  ["a changed head", { headRefOid: "0".repeat(40) }],
  ["a fork", { isCrossRepository: true }],
  ["a different target", { baseRefName: "production" }],
  [
    "a failed check",
    { statusCheckRollup: [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "FAILURE" }] },
  ],
  ["a requested review", { reviewDecision: "REVIEW_REQUIRED" }],
])
  test(label + " leaves the PR for a human", (t) => {
    const p = setup(t, { pull });
    p.create("two", "--auto-merge");
    p.advance("run", "story", "plan", "checks");
    p.fail("approve", "two", "commit");
    assert.equal(p.job().delivery.status, "needs-human");
    p.fail("run", "two");
    assert.equal(p.calls("pr merge").length, 0);
    assert.equal(p.calls("push").length, 1);
  });

test("high-risk work stays in draft even with automatic merge selected", (t) => {
  const p = setup(t, {}, {}, { intake: { ...intake, risk: "high" } });
  p.create("two", "--auto-merge");
  p.advance("run", "story", "plan", "checks");
  assert.match(p.fail("approve", "two", "commit"), /high-risk/);
  assert.equal(p.calls("pr ready").length, 0);
  assert.equal(p.calls("pr merge").length, 0);
});

test("a sensitive path overrides a low-risk classification", (t) => {
  const p = setup(t, {}, { securityGlobs: ["app.mjs"] });
  p.create("two", "--auto-merge");
  const job = p.advance("run", "story", "plan", "checks");
  assert.equal(job.outputs.intake.risk, "low");
  assert.match(p.fail("approve", "two", "commit"), /Sensitive/);
  assert.equal(p.calls("pr create").length, 1);
  assert.equal(p.calls("pr ready").length, 0);
  assert.equal(p.calls("pr merge").length, 0);
});

test("a failing second local gate prevents a merge even after remote CI passed", (t) => {
  const check =
    "const fs=require('node:fs'); if(fs.existsSync('ignored.txt'))process.exit(4);fs.writeFileSync('ignored.txt','once')";
  const p = setup(t, {}, { checks: [[process.execPath, "-e", check]] });
  p.create("two", "--auto-merge");
  p.advance("run", "story", "plan", "checks");
  assert.match(p.fail("approve", "two", "commit"), /pre-merge checks failed/);
  assert.match(read(p.file("checks-1.log")), /exit=0/);
  assert.match(read(p.file("premerge-1.log")), /exit=4/);
  assert.equal(p.calls("pr merge").length, 0);
});

for (const state of ["mergeDenied", "unconfirmed"])
  test("GitHub result " + state + " never counts as a merge", (t) => {
    const p = setup(t, { [state]: true });
    p.create("two", "--auto-merge");
    p.advance("run", "story", "plan", "checks");
    assert.match(p.fail("approve", "two", "commit"), /not confirmed|Branch policy refused/);
    assert.equal(p.job().delivery.status, "needs-human");
    p.fail("run", "two");
    assert.equal(p.calls("pr merge").length, 1);
  });

test("an edited issue after publishing stops a pending merge", (t) => {
  const p = setup(
    t,
    { pull: { headRefName: "fourline/gh-12", statusCheckRollup: [] } },
    { timeoutSeconds: 3 },
  );
  const id = "gh-12";
  p.run("sync", "--issue", "12", "--auto-merge");
  p.run("run", id);
  for (const step of ["story", "plan", "checks", "commit"]) p.run("approve", id, step);
  assert.equal(p.job(id).delivery.status, "checking");
  p.set({
    pull: { headRefName: "fourline/gh-12", isDraft: false },
    issue: { ...issue, body: "n should be 3" },
  });
  p.fail("run", id);
  const job = p.job(id);
  assert.equal(job.delivery.status, "needs-human");
  assert.equal(job.issueState, "changed");
  assert.equal(p.calls("pr merge").length, 0);
});

test("all CI statuses must explicitly pass and the merge must be clean", () => {
  const success = { __typename: "StatusContext", state: "SUCCESS" };
  const ready = {
    reviewDecision: "APPROVED",
    statusCheckRollup: [success],
    mergeStateStatus: "CLEAN",
  };
  assert.equal(ciReady(ready), true);
  assert.throws(() => ciReady({ ...ready, statusCheckRollup: Array(100).fill(success) }));
  assert.equal(ciReady({ ...ready, mergeStateStatus: "UNKNOWN" }), false);
  assert.equal(
    ciReady({ ...ready, statusCheckRollup: [success, { ...success, state: "PENDING" }] }),
    false,
  );
  for (const mergeStateStatus of ["BEHIND", "DIRTY", "BLOCKED", "UNSTABLE", "unexpected"])
    assert.throws(() => ciReady({ ...ready, mergeStateStatus }));
  for (const state of ["ERROR", "FAILURE", null])
    assert.throws(() => ciReady({ ...ready, statusCheckRollup: [success, { ...success, state }] }));
});
