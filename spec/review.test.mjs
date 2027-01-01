import assert from "node:assert/strict";
import test from "node:test";
import { change, intake, json, offline, pass, read, repo, write } from "./support.mjs";

test("strict routing rejects aliases, unverifiable models and conflicting repair or specialist overrides", (t) => {
  const p = repo(t);
  const calls = offline(p, {});
  const create = (provider, reviewer) =>
    p.fail(
      "new",
      "testjob",
      "Task",
      "--provider",
      provider,
      "--reviewer",
      reviewer,
      "--independent-review",
    );
  for (const [a, b] of [
    ["claude", "anthropic"],
    ["codex", "openai"],
    ["claude", "claude"],
    ["command", "codex"],
    ["codex", "manual"],
  ])
    assert.match(create(a, b), /independent review/i);
  p.configure({ roleProviders: { repair: "openai" } });
  assert.match(create("claude", "codex"), /independent review/i);
  p.configure({
    provider: "codex",
    independentReview: true,
    roleProviders: { review: "claude", accessibility: "claude" },
  });
  assert.match(p.fail("doctor"), /security/i);
  p.configure({ independentReview: "yes" });
  p.fail("doctor");
  assert.deepEqual(calls(), []);
  assert.equal(p.git("worktree", "list").trim().split("\n").length, 1);
});

test("strict reviewers receive the story, plan, diff and checks without the authors’ summaries", (t) => {
  const p = repo(
    t,
    {},
    {
      intake: { ...intake, area: "fullstack", risk: "high" },
      backend: { ...change, summary: "builder-only narrative" },
      review: { ...pass, summary: "first-review-only narrative" },
    },
  );
  const calls = offline(p, { replies: json(p.responses) });
  p.create("two", "--provider", "claude", "--reviewer", "codex", "--independent-review");
  const job = p.advance("run", "story", "plan", "checks");
  assert.equal(job.stage, "approve-commit");
  assert.deepEqual(job.reviewers, ["review", "security", "accessibility", "ui", "ux"]);
  assert.equal(JSON.parse(p.run("status", "--json"))[0].independentReview, true);
  const reviews = calls().filter((c) => c.cmd === "codex");
  assert.equal(reviews.length, 5);
  for (const call of reviews) {
    const data = JSON.parse(call.input.split("## Job data (JSON)\n")[1]);
    assert.deepEqual(Object.keys(data.prior_work), ["intake", "story", "plan"]);
    assert.doesNotMatch(call.input, /builder-only narrative|first-review-only narrative/);
    assert.match(data.staged_diff, /n = 2/);
    assert.equal(data.last_checks[0].exit, 0);
  }
  assert.match(read(p.file("pull-request.md")), /review \(codex\)/);
  assert.match(p.fail("use", "two", "openai", "--role", "repair"), /independent review/i);
  p.fail("use", "two", "manual", "--role", "review");
  const evidence = job.history.find((e) => e.action === "security");
  assert.equal(evidence.tree, job.verifiedTree);
  assert.equal(evidence.passed, true);
  evidence.round = 0;
  write(p.file("job.json"), job);
  assert.match(p.fail("approve", "two", "commit"), /independent security evidence/);
  evidence.round = job.round;
  write(p.file("job.json"), job);
  assert.equal(p.advance("commit").stage, "committed");
});

test("failed reviewer never falls back to the author and can resume after recovery", (t) => {
  const p = repo(t);
  const replies = json(p.responses);
  offline(p, { replies: { ...replies, review: "error" } });
  p.create("two", "--provider", "codex", "--reviewer", "claude", "--independent-review");
  p.advance("run", "story", "plan");
  p.fail("approve", "two", "checks");
  assert.equal(p.job().stage, "review");
  assert.ok(!p.job().outputs.review);
  p.fail("approve", "two", "commit");
  p.fail("use", "two", "codex", "--role", "review");
  write(p.env.FIXTURE_DATA, { replies });
  assert.equal(p.advance("run").stage, "approve-commit");
});

for (const provider of ["openai", "anthropic"])
  test(provider + " checks the API-reported writer and reviewer models, including aliases", (t) => {
    const p = repo(t, { provider });
    const replies = json(p.responses);
    p.env[provider.toUpperCase() + "_API_KEY"] = "example-key";
    p.env[provider.toUpperCase() + "_MODEL"] = "writer-a";
    const calls = offline(p, { replies, models: { review: "writer-a" } });
    assert.match(p.fail("new", "two", "Task", "--review-model", "WRITER-A"), /differ/i);
    p.create("two", "--review-model", "reader-b");
    p.advance("run", "story", "plan");
    assert.match(p.fail("approve", "two", "checks"), /same model/i);
    assert.equal(p.job().stage, "review");
    assert.equal(calls().at(-1).body.model, "reader-b");
    assert.equal(calls().find((c) => c.cmd === "fetch").body.model, "writer-a");
    write(p.env.FIXTURE_DATA, { replies, models: { review: "" } });
    assert.match(p.fail("run", "two"), /report the model/);
    write(p.env.FIXTURE_DATA, { replies });
    const job = p.advance("run", "commit");
    assert.equal(job.stage, "committed");
    assert.equal(job.history.find((e) => e.action === "review").model, "reader-b");
    assert.equal(job.history.find((e) => e.action === "tests").model, "writer-a");
    assert.doesNotMatch(read(p.file("job.json")), /example-key/);
  });

test("a repaired patch gets a fresh independent review", (t) => {
  const p = repo(t);
  const replies = {
    ...json(p.responses),
    repair: {
      summary: "Add a comment.",
      edits: [{ path: "app.mjs", before: "n = 2;", after: "n = 2; // corrected" }],
    },
  };
  offline(p, {
    replies: { ...replies, review: { summary: "Explain the constant.", verdict: "changes" } },
  });
  p.create("two", "--provider", "claude", "--reviewer", "codex", "--independent-review");
  const repair = p.advance("run", "story", "plan", "checks");
  assert.equal(repair.stage, "approve-checks");
  assert.equal(repair.round, 2);
  p.fail("approve", "two", "commit");
  write(p.env.FIXTURE_DATA, { replies });
  const final = p.advance("checks", "commit");
  assert.deepEqual(
    final.history.filter((e) => e.action === "review").map((e) => [e.round, e.passed]),
    [
      [1, false],
      [2, true],
    ],
  );
});
