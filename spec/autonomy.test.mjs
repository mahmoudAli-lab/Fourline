import { test } from "node:test";
import assert from "node:assert/strict";
import { repo, offline, write, json, intake } from "./support.mjs";

const authorize = ["authorize", "--issue", "12", "--allow", "app.mjs", "--auto-pr"];
const run = ["factory", "--issue", "12", "--mode", "autonomous", "--auto-pr", "--json"];
const url = "https://github.com/org/shop/pull/42";
const issue = {
  number: 12,
  title: "Raise the counter",
  state: "OPEN",
  body: "n should be 2. @private-account",
};
function fixture(t, config = {}, replies = {}, remote = {}) {
  const p = repo(
    t,
    {
      version: 2,
      execution: { type: "docker", image: "fourline-test" },
      usage: { maxTokens: 200 },
      provider: "openai",
      ...config,
    },
    replies,
  );
  p.git("remote", "add", "origin", "https://github.com/org/shop.git");
  Object.assign(p.env, { OPENAI_API_KEY: "test", OPENAI_MODEL: "example" });
  const data = {
    issue,
    url,
    pull: { headRefName: "fourline/gh-12" },
    remoteBase: p.git("rev-parse", "HEAD"),
    replies: json(p.responses),
    usage: { input_tokens: 2, output_tokens: 1 },
    ...remote,
  };
  const trace = offline(p, data);
  const calls = (action) =>
    trace().filter((e) => e.cmd === action || e.args?.slice(0, 2).join(" ") === action);
  function preview(args = authorize) {
    return p.run(...args).match(/--confirm ([a-f0-9]{64})/)[1];
  }
  function approve(args = authorize) {
    const id = preview(args);
    p.run(...args, "--confirm", id);
    return id;
  }
  return {
    ...p,
    calls,
    approve,
    preview,
    set: (s) => write(p.env.FIXTURE_DATA, { ...data, ...s }),
  };
}
test("a confirmed issue makes exactly one matching draft, with no free-form text or merge", (t) => {
  const p = fixture(t);
  assert.match(p.fail(...run), /No active approval/);
  assert.equal(p.git("branch", "--list", "fourline/*"), "");
  const policy = p.approve();
  assert.equal(p.calls("fetch").length, 0);
  const out = JSON.parse(p.run(...run));
  assert.equal(out.policyId, policy);
  assert.equal(out.mode, "autonomous");
  assert.equal(out.deliveryStatus, "draft");
  assert.equal(out.pr, url);
  assert.equal(JSON.parse(p.run(...run)).pr, url);
  assert.equal(JSON.parse(p.run("factory", "--resume", out.id, "--json")).pr, url);
  assert.equal(p.calls("push").length, 1);
  assert.equal(p.calls("pr create").length, 1);
  assert.equal(p.calls("pr ready").length, 0);
  assert.equal(p.calls("pr merge").length, 0);
  assert.match(p.calls("pr create")[0].args.join(" "), /--draft/);
  assert.doesNotMatch(p.calls("pr create")[0].args.join(" "), /private-account|Raise the counter/);
  const job = p.job(out.id);
  assert.deepEqual(
    job.history
      .filter((e) => e.action.startsWith("approved-"))
      .map((e) => [e.action, e.approvalSource, e.policyId]),
    ["story", "plan", "checks", "commit"].map((step) => ["approved-" + step, "policy", policy]),
  );
  assert.equal(p.git("rev-parse", "HEAD"), job.base);
  assert.equal(job.tree, job.verifiedTree);
  assert.equal(p.calls("snapshot").length, 1);
  assert.deepEqual(
    JSON.parse(p.calls("fetch")[0].body.input.split("## Job data (JSON)\n")[1])
      .repository_paths_sample,
    ["app.mjs"],
  );
});
test("local autonomous work stays local and cannot be promoted or resumed with different settings", (t) => {
  const p = fixture(t);
  const args = ["Change n to two", "--id", "two"];
  p.approve(["authorize", ...args, "--allow", "app.mjs"]);
  const out = JSON.parse(p.run("factory", ...args, "--mode", "autonomous", "--json"));
  assert.equal(out.stage, "committed");
  assert.equal(out.delivery, "local");
  p.fail("pr", "two");
  p.fail("factory", ...args, "--mode", "autonomous", "--auto-merge");
  p.fail("factory", "--resume", "two", "--mode", "supervised");
  p.fail("factory", ...args, "--mode", "supervised");
  assert.equal(p.calls("push").length, 0);
});
test("stale confirmation, changed issue, policy revocation and edited checks stop before model work", (t) => {
  const p = fixture(t);
  const stale = p.preview();
  const next = { ...issue, title: "A different change" };
  p.set({ issue: next });
  assert.match(p.fail(...authorize, "--confirm", stale), /preview changed/);
  p.approve();
  p.set({ issue });
  assert.match(p.fail(...run), /no longer matches/);
  p.set({ issue: next });
  p.configure({ checks: [["node", "new-check.mjs"]] });
  assert.match(p.fail(...run), /no longer matches/);
  p.run("authorize", "--revoke", "gh-12");
  assert.match(p.fail(...run), /No active approval/);
  assert.equal(p.calls("fetch").length, 0);
  assert.equal(p.calls("push").length, 0);
});
test("unsafe policy choices are refused and delivery cannot escalate", (t) => {
  const p = fixture(t);
  for (const bad of ["*.mjs", "auth.ts", "../elsewhere", "package.json", ".github/hooks.yml"])
    p.fail(...authorize, "--allow", bad);
  p.fail("factory", "--issue", "12", "--mode", "autonomous", "--auto-merge");
  p.approve(authorize.slice(0, -1));
  assert.match(p.fail(...run), /no longer matches/);
  p.configure({ shareFailureOutput: true });
  assert.match(p.fail(...authorize), /Disable shareFailureOutput/);
  p.configure({ provider: "command", shareFailureOutput: false });
  assert.match(p.fail(...authorize), /direct OpenAI/);
  p.configure({ provider: "openai", usage: {} });
  assert.match(p.fail(...authorize), /token or USD/);
  p.configure({ execution: undefined, usage: { maxTokens: 100 } });
  assert.match(p.fail(...authorize), /Docker checks/);
  assert.equal(p.calls("fetch").length, 0);
});
for (const [what, config, overrides, pattern] of [
  [
    "a request for clarification",
    {},
    { intake: { ...intake, decision: "clarify" } },
    /needs-info|clarify/,
  ],
  ["high risk", {}, { intake: { ...intake, risk: "high" } }, /Only low-risk/],
  ["a spending limit", { usage: { maxTokens: 3 } }, {}, /Token limit reached/],
  [
    "unapproved file",
    {},
    {
      backend: {
        summary: "Exceed scope",
        edits: [{ path: "extra.txt", before: null, after: "new" }],
      },
    },
    /outside the approved files/,
  ],
  ["invalid review", {}, { review: "malformed" }, /review requires a JSON object/],
]) {
  test(what + " stops delegated work and direct commands cannot bypass the decision", (t) => {
    const p = fixture(t, config, overrides);
    p.approve();
    assert.match(p.fail(...run), pattern);
    const job = p.job("gh-12");
    assert.equal(job.commit, undefined);
    assert.equal(p.gitAt(job.worktree, "status", "--short").includes("extra.txt"), false);
    p.fail("approve", job.id, "commit");
    p.fail("use", job.id, "manual");
    p.fail("budget", job.id, "--tokens", "500");
    p.fail("run", job.id);
    p.run("run", "--all");
    p.run("authorize", "--revoke", job.id);
    assert.match(p.fail("factory", "--resume", job.id), /No active approval/);
    assert.equal(p.calls("push").length, 0);
  });
}
test("lost draft response is recovered, with live authorization and no duplicate push", (t) => {
  const p = fixture(t, {}, {}, { createError: true });
  p.approve();
  assert.match(p.fail(...run), /Lost connection/);
  const job = p.job("gh-12");
  assert.ok(job.commit);
  p.set({
    remoteHead: job.commit,
    existing: [
      {
        url,
        state: "OPEN",
        baseRefName: "main",
        headRefName: job.branch,
        headRefOid: job.commit,
        isCrossRepository: false,
        isDraft: true,
      },
    ],
  });
  assert.equal(JSON.parse(p.run("factory", "--resume", job.id, "--json")).pr, url);
  assert.equal(p.calls("push").length, 1);
  assert.equal(p.calls("pr create").length, 1);
});

for (const [condition, remote, pattern, pushes, drafts] of [
  ["missing token counts", { usage: null }, /Incomplete token counts/, 0, 0],
  ["moved base before push", { remoteBase: "a".repeat(40) }, /Remote base differs/, 0, 0],
  ["moved base after push", { afterPushBase: "a".repeat(40) }, /Remote branch main moved/, 1, 0],
  ["moved head after push", { afterPushHead: "b".repeat(40) }, /Remote branch .* moved/, 1, 0],
  ["retargeted draft", { pull: { baseRefName: "other" } }, /Unable to confirm/, 1, 1],
]) {
  test("autonomous delivery stops on " + condition, (t) => {
    const p = fixture(t, {}, {}, remote);
    p.approve();
    assert.match(p.fail(...run), pattern);
    assert.equal(p.calls("push").length, pushes);
    assert.equal(p.calls("pr create").length, drafts);
    assert.equal(p.job("gh-12").pr, undefined);
  });
}

test("failed Docker setup requires a fresh resume and the original permission", (t) => {
  const p = fixture(t, {}, {}, { dockerFail: "run" });
  p.approve();
  assert.match(p.fail(...run), /Docker verification stopped.*factory --resume/);
  assert.equal(p.job("gh-12").stage, "checks");
  assert.equal(p.calls("push").length, 0);
  p.set({ dockerFail: null });
  p.run("authorize", "--revoke", "gh-12");
  assert.match(p.fail("factory", "--resume", "gh-12"), /No active approval/);
  p.approve();
  assert.equal(JSON.parse(p.run("factory", "--resume", "gh-12", "--json")).pr, url);
  assert.equal(p.calls("push").length, 1);
});
