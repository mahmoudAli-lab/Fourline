import assert from "node:assert/strict";
import { mkdirSync, rmdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { intake, json, offline, pass, read, repo, write } from "./support.mjs";

const panel = ["review", "security", "accessibility", "ui", "ux"];
const uiWork = { intake: { ...intake, area: "fullstack", risk: "medium" } };

test("five real reviewers overlap, receive the same patch and cannot see peer answers", (t) => {
  const p = repo(t, {}, { ...uiWork, barrier: panel });
  p.configure({
    command: [
      process.execPath,
      fileURLToPath(new URL("./fixtures/panel.mjs", import.meta.url)),
      p.responses,
    ],
  });
  p.create();
  const job = p.advance("run", "story", "plan", "checks");
  assert.equal(job.stage, "approve-commit");
  assert.deepEqual(job.reviewers, panel);
  for (const role of panel) {
    const prompt = read(p.responses + "-" + role);
    const data = JSON.parse(prompt.split("## Job data (JSON)\n")[1]);
    assert.match(data.staged_diff, /n = 2/);
    assert.ok(panel.every((r) => !data.prior_work[r]));
    assert.equal(read(p.file("prompt-" + role + ".md")), prompt);
    assert.equal(job.history.filter((e) => e.action === role && e.tree === job.tree).length, 1);
    assert.match(read(p.file("pull-request.md")), new RegExp("\\*\\*" + role + "\\*\\*"));
  }
});

test("a failed peer blocks approval and retry only repeats missing verdicts", (t) => {
  const p = repo(t, {}, { ...uiWork, ui: "not JSON" });
  p.create();
  p.advance("run", "story", "plan");
  assert.match(p.fail("approve", "two", "checks"), /ui requires a JSON object/);
  const failed = p.job();
  assert.equal(failed.stage, "ui");
  assert.equal(failed.outputs.ux.verdict, "pass");
  assert.equal(failed.history.filter((e) => e.action === "provider-attempt").length, 1);
  p.fail("approve", "two", "commit");
  write(p.responses, { ...json(p.responses), ui: pass });
  const done = p.advance("run", "commit");
  assert.equal(done.stage, "committed");
  for (const r of panel) assert.equal(done.history.filter((e) => e.action === r).length, 1);
  assert.equal(JSON.parse(p.run("usage", "two", "--json")).total.calls, 12);
});

test("a missing review artifact cannot advance the saved commit gate", (t) => {
  const p = repo(t, {}, uiWork);
  p.create();
  const before = p.advance("run", "story", "plan");
  // Approval and checks add two entries before the first review.
  const file = p.file(String(before.history.length + 3).padStart(3, "0") + "-review.md");
  mkdirSync(file);
  p.fail("approve", "two", "checks");
  assert.equal(p.job().stage, "review");
  p.fail("approve", "two", "commit");
  rmdirSync(file);
  assert.equal(p.advance("run").stage, "approve-commit");
});

test("CSS-only changes get UI and UX review and both findings reach a single repair", (t) => {
  const p = repo(
    t,
    { roleProviders: { repair: "manual" } },
    {
      ui: { verdict: "changes", summary: "Fix narrow layout." },
      ux: { verdict: "changes", summary: "Restore the cancel action." },
      tests: {
        summary: "Add CSS.",
        edits: [{ path: "theme.css", before: null, after: ".box { color: red }" }],
      },
    },
  );
  p.create();
  const job = p.advance("run", "story", "plan", "checks");
  assert.deepEqual(job.reviewers, ["review", "accessibility", "ui", "ux"]);
  assert.equal(job.waiting, "repair");
  assert.deepEqual(job.findings, ["ui: Fix narrow layout.", "ux: Restore the cancel action."]);
  assert.match(read(p.file("prompt.md")), /Fix narrow layout.*\n.*Restore the cancel action/);
});

test("with a cap the runner checks the cost between reviewers", (t) => {
  const p = repo(t, { version: 2, provider: "claude", usage: { maxTokens: 7 } }, uiWork);
  const calls = offline(p, {
    replies: json(p.responses),
    usage: { input_tokens: 1, output_tokens: 0 },
  });
  p.create();
  p.advance("run", "story", "plan");
  assert.match(p.fail("approve", "two", "checks"), /Token limit reached/);
  assert.equal(calls().length, 7);
  assert.equal(p.job().stage, "security");
  p.run("budget", "two", "--tokens", "20");
  assert.equal(p.advance("run").stage, "approve-commit");
  assert.equal(calls().length, 11);
});
