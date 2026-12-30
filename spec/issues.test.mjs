import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { offline, read, repo, write } from "./support.mjs";

const issue = { number: 12, state: "OPEN", title: "Update constant", body: "Change n to 2." };
const edit = { ...issue, body: "Change n to 3." };
const url = "https://github.com/org/shop/pull/42";
const id = "gh-12";
function imported(t) {
  const p = repo(t);
  const calls = offline(p, { issue, url });
  const update = (value, extra = {}) => write(p.env.FIXTURE_DATA, { issue: value, url, ...extra });
  p.git("remote", "add", "origin", "https://github.com/org/shop.git");
  p.run("sync", "--issue", "12", "--include", "app.mjs");
  const advance = (...steps) => {
    for (const step of steps) {
      if (step === "run") p.run("run", id);
      else p.run("approve", id, step);
    }
    return p.job(id);
  };
  return { ...p, calls, update, advance };
}

test("edited issue pauses checks, preserves the patch and starts a fresh linked revision", (t) => {
  const p = imported(t);
  const before = p.advance("run", "story", "plan");
  assert.match(before.issueDigest, /^[a-f0-9]{64}$/);
  assert.equal(
    before.history.find((e) => e.action === "approved-story").issueDigest,
    before.issueDigest,
  );
  const patch = read(p.file("changes.patch", id));
  p.update(edit);
  assert.match(p.fail("sync"), /issue\.diff/);
  assert.match(p.fail("approve", id, "checks"), /refresh gh-12/);
  assert.ok(!existsSync(p.file("checks-1.log", id)));
  assert.match(read(p.file("issue.diff", id)), /- "Change n to 2\."\n\+ "Change n to 3\."/);
  const status = JSON.parse(p.run("status", "--json"))[0];
  assert.equal(status.issueState, "changed");
  assert.equal(status.next, "fourline refresh gh-12");
  assert.doesNotMatch(read(fileURLToPath(p.run("board").trim())), /Change n to 3/);
  p.run("refresh", id);
  const next = p.job("gh-12-r2"),
    previous = p.job(id);
  assert.equal(previous.stage, "superseded");
  assert.equal(previous.replacedBy, next.id);
  assert.equal(previous.worktree, before.worktree);
  assert.equal(read(p.file("changes.patch", id)), patch);
  assert.equal(p.gitAt(before.worktree, "show", ":app.mjs"), "export const n = 2;");
  assert.equal(next.revises, id);
  assert.equal(next.stage, "intake");
  assert.equal(next.request, "Update constant\n\nChange n to 3.");
  assert.deepEqual(next.outputs, {});
  assert.deepEqual(next.include, before.include);
  assert.deepEqual(next.config, before.config);
  assert.notEqual(next.worktree, before.worktree);
  assert.equal(next.history.length, 1);
  assert.equal(p.gitAt(next.worktree, "status", "--short"), "");
  assert.match(p.run("sync", "--issue", "12"), /gh-12-r2/);
  p.fail("refresh", next.id);
  p.fail("approve", next.id, "checks");
  p.fail("run", id);
  p.fail("use", id, "manual");
  p.fail("refresh", id);
  p.update({ ...edit, title: "Revise again" });
  p.run("refresh", next.id);
  assert.match(p.run("sync"), /gh-12-r3/);
});

test("title edits, closures and failed lookups stop approval. Unchanged requirements resume", (t) => {
  const p = imported(t);
  p.advance("run");
  for (const [item, err, state] of [
    [{ ...issue, title: "Other title" }, false, "changed"],
    [{ ...issue, state: "CLOSED" }, false, "closed"],
    [{ ...issue, number: 99 }, false, "unavailable"],
    [issue, true, "unavailable"],
  ]) {
    p.update(item, { ghError: err });
    p.fail("approve", id, "story");
    const job = p.job(id);
    assert.equal(job.stage, "approve-story");
    assert.equal(job.issueState, state);
    assert.equal(
      job.history.some((e) => e.action === "approved-story"),
      false,
    );
    assert.equal(job.request, issue.title + "\n\n" + issue.body);
  }
  p.update({ ...issue, labels: ["new"], comments: ["request update"], updatedAt: "later" });
  assert.equal(p.advance("story").stage, "approve-plan");
  assert.equal(p.job(id).issueState, undefined);
  p.update(edit);
  p.fail("approve", id, "plan");
  assert.equal(p.job(id).stage, "approve-plan");
});

test("publication rechecks changes after approval, after PR lookup and after a push", (t) => {
  const p = imported(t);
  p.advance("run", "story", "plan", "checks");
  p.update(edit);
  p.fail("approve", id, "commit");
  assert.equal(p.job(id).stage, "approve-commit");
  p.update(issue);
  const job = p.advance("commit");
  const pushes = () => p.calls().filter((c) => c.cmd === "push");
  p.update(edit);
  p.fail("pr", id);
  assert.equal(pushes().length, 0);
  p.update(edit, { issues: [issue, edit] });
  p.fail("pr", id);
  assert.equal(pushes().length, 0);
  p.update(edit, { issues: [issue, issue, edit] });
  p.fail("pr", id);
  assert.equal(pushes().length, 1);
  assert.equal(
    p.calls().some((c) => c.args[1] === "create"),
    false,
  );
  assert.equal(p.job(id).commit, job.commit);
  assert.equal(p.job(id).stage, "committed");
  p.update(issue);
  assert.equal(p.run("pr", id).trim(), url);
  const count = p.calls().length;
  assert.equal(p.run("pr", id).trim(), url);
  assert.equal(p.calls().length, count);
  p.fail("refresh", id);
});

test("legacy imported jobs compare their saved text and never adopt edited requirements", (t) => {
  const p = imported(t);
  const job = p.job(id);
  delete job.issueDigest;
  write(p.file("job.json", id), job);
  p.update(edit);
  p.fail("run", id);
  assert.equal(p.job(id).stage, "intake");
  p.update({ ...issue, body: issue.body + "\n" });
  assert.equal(p.advance("run").stage, "approve-story");
});

test("sync cannot promise strict review on an existing ordinary job", (t) => {
  const p = imported(t);
  assert.match(
    p.fail("sync", "--issue", "12", "--independent-review", "--reviewer", "claude"),
    /saved review policy/,
  );
  assert.equal(p.job(id).config.independentReview, undefined);
});

test("strict issue jobs keep their policy across refresh after a local commit", (t) => {
  const p = repo(t);
  offline(p, { issue, replies: JSON.parse(read(p.responses)) });
  p.git("remote", "add", "origin", "https://github.com/org/shop.git");
  p.run("sync", "--issue", "12", "--provider", "codex", "--reviewer", "claude", "--independent-review");
  p.run("run", id);
  for (const step of ["story", "plan", "checks", "commit"]) p.run("approve", id, step);
  const original = p.job(id);
  write(p.env.FIXTURE_DATA, { issue: edit });
  p.fail("pr", id);
  p.run("refresh", id);
  const next = p.job("gh-12-r2");
  assert.equal(next.config.independentReview, true);
  assert.equal(next.config.roleProviders.review, "claude");
  assert.equal(next.commit, undefined);
  assert.equal(next.verifiedTree, undefined);
  assert.equal(p.git("rev-parse", original.branch), original.commit);
  assert.equal(p.job(id).commit, original.commit);
  p.fail("pr", id);
});
