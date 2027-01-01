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

test("factory works on one issue and opens one draft only after commit approval", (t) => {
  const p = setup(t);
  p.create("unrelated");
  const args = ["factory", "--issue", "12", "--mode", "supervised", "--auto-pr", "--json"];
  const start = JSON.parse(p.run(...args));
  assert.equal(start.id, "gh-12");
  assert.equal(start.approval, "story");
  assert.equal(start.delivery, "draft");
  assert.deepEqual(JSON.parse(p.run(...args)), start);
  for (const step of ["story", "plan", "checks"]) p.run("approve", start.id, step);
  assert.equal(JSON.parse(p.run(...args)).approval, "commit");
  assert.equal(p.calls("push").length, 0);
  assert.equal(p.calls("pr create").length, 0);
  p.run("approve", start.id, "commit");
  const end = JSON.parse(p.run(...args));
  assert.equal(end.stage, "published");
  assert.equal(end.deliveryStatus, "draft");
  assert.equal(end.pr, url);
  assert.equal(p.calls("push").length, 1);
  assert.equal(p.calls("pr create").length, 1);
  assert.equal(p.calls("pr ready").length, 0);
  assert.equal(p.calls("pr merge").length, 0);
  assert.equal(p.job("unrelated").stage, "intake");
});

test("factory pauses on issue edits, follows refresh and never inherits an old approval", (t) => {
  const p = setup(t);
  const args = ["factory", "--issue", "12", "--json"];
  const start = JSON.parse(p.run(...args));
  p.run("approve", start.id, "story");
  assert.match(p.fail(...args, "--auto-merge"), /cannot change/);
  p.set({ issue: { ...issue, body: "New acceptance criteria" } });
  const changed = JSON.parse(p.fail(...args));
  assert.equal(changed.stopReason, "issue-changed");
  assert.equal(changed.approval, null);
  assert.equal(changed.next, "fourline refresh gh-12");
  p.run("refresh", start.id);
  const next = JSON.parse(p.run(...args));
  assert.equal(next.id, "gh-12-r2");
  assert.notEqual(next.revision, start.revision);
  assert.equal(next.approval, "story");
  assert.equal(next.delivery, "local");
  p.set({ issue: { ...issue, state: "CLOSED" } });
  assert.equal(JSON.parse(p.fail(...args)).stopReason, "issue-closed");
  assert.equal(p.calls("push").length, 0);
});

test("factory safely recovers an interrupted draft without a second push", (t) => {
  const p = setup(t, { createError: true });
  const id = "gh-12";
  p.run("factory", "--issue", "12", "--auto-pr");
  for (const step of ["story", "plan", "checks"]) p.run("approve", id, step);
  assert.match(p.fail("approve", id, "commit"), /Lost connection after push/);
  const { commit } = p.job(id);
  assert.ok(commit);
  const args = ["factory", "--resume", id, "--json"];
  assert.match(p.fail("factory", "--issue", "12"), /differ from saved/);
  p.set({ remoteHead: "b".repeat(40) });
  assert.match(p.fail(...args), /remote job branch points to a different commit/);
  assert.equal(p.calls("pr create").length, 1);
  p.set({ createError: false, remoteHead: commit });
  const result = JSON.parse(p.run(...args));
  assert.equal(result.pr, url);
  assert.equal(result.commit, commit);
  assert.equal(p.calls("pr create").length, 2);
  assert.equal(p.calls("push").length, 1);
});

test("resume only reuses a single matching draft after losing the create response", (t) => {
  const p = setup(t, { createError: true });
  p.run("factory", "Increase n", "--id", "two", "--auto-pr");
  p.advance("story", "plan", "checks");
  p.fail("approve", "two", "commit");
  const args = ["factory", "--resume", "two", "--json"];
  const draft = {
    url,
    state: "OPEN",
    baseRefName: "main",
    headRefName: "fourline/two",
    headRefOid: p.job().commit,
    isCrossRepository: false,
    isDraft: true,
  };
  for (const existing of [
    [{ ...draft, state: "CLOSED" }],
    [{ ...draft, headRefName: "fourline/another" }],
    [{ ...draft, url: "https://github.com/org/other/pull/42" }],
    [{ ...draft, baseRefName: "other" }],
    [{ ...draft, isDraft: false }],
    [draft, draft],
    {},
  ]) {
    p.set({ existing });
    assert.match(p.fail(...args), /"stopReason":\s*"error"/);
  }
  p.set({ existing: [draft] });
  assert.equal(JSON.parse(p.run(...args)).pr, url);
  const list = p.calls("pr list")[0].args;
  assert.equal(list[list.indexOf("--state") + 1], "all");
  assert.equal(p.calls("push").length, 1);
  assert.equal(p.calls("pr create").length, 1);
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
