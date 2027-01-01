import assert from "node:assert/strict";
import { request } from "node:http";
import test from "node:test";
import { startLive } from "../dist/live.js";
import { Project } from "../dist/project.js";
import { change, repo, read, write } from "./support.mjs";

async function open(t, p) {
  const { server, url } = await startLive(new Project(p.root));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { origin, hash } = new URL(url);
  const authorization = "Bearer " + hash.slice(1);
  function post(path, body, overrides = {}) {
    return fetch(origin + path, {
      method: "POST",
      headers: { authorization, origin, "content-type": "application/json", ...overrides },
      body: JSON.stringify({ id: "two", ...body }),
    });
  }
  async function job() {
    const response = await post("/job", {});
    assert.equal(response.status, 200);
    return response.json();
  }
  function act({ step, revision }, action = "approve", note) {
    return post("/action", {
      action,
      revision,
      step: action === "approve" ? step : undefined,
      note,
    });
  }
  return { origin, authorization, post, job, act };
}

test("live board binds to loopback and checks the session, origin and host", async (t) => {
  const p = repo(t);
  p.create();
  const b = await open(t, p);
  assert.match(b.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const page = await fetch(b.origin);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  const html = await page.text();
  assert.ok(!html.includes(b.authorization.slice(7)));
  assert.ok(!html.includes(p.job().request));
  assert.equal((await fetch(b.origin + "/events")).status, 401);
  assert.equal((await b.post("/job", {}, { authorization: "Bearer wrong" })).status, 401);
  assert.equal((await b.post("/job", {}, { origin: "https://other.invalid" })).status, 403);
  assert.equal((await b.post("/action", {}, { origin: "null" })).status, 403);
  assert.equal((await b.post("/job", { id: "../two" })).status, 400);
  const status = await new Promise((resolve, reject) => {
    request(b.origin, { headers: { host: "other.invalid" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    })
      .on("error", reject)
      .end();
  });
  assert.equal(status, 403);
  for (const flag of ["--sample", "--details", "--output=./report.html"])
    p.fail("board", "--live", flag);
  assert.equal(p.job().stage, "intake");
});

test("live events reflect CLI actions and reconnecting never replays them", async (t) => {
  const p = repo(t);
  p.create();
  const b = await open(t, p);
  async function watch() {
    const response = await fetch(b.origin + "/events", {
      headers: { authorization: b.authorization },
      signal: AbortSignal.timeout(30000),
    });
    const stream = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "";
    return {
      async until(stage) {
        while (true) {
          const { value, done } = await stream.read();
          assert.ok(!done);
          const frames = (pending + value).split("\n\n");
          pending = frames.pop();
          for (const frame of frames)
            if (JSON.parse(frame.slice(6)).jobs[0].stage === stage) return;
        }
      },
      stop: () => stream.cancel(),
    };
  }
  const first = await watch();
  await first.until("intake");
  p.advance("run");
  await first.until("approve-story");
  await first.stop();
  const before = p.job();
  const second = await watch();
  await second.until("approve-story");
  await second.stop();
  assert.deepEqual(p.job(), before);
});

test("two tabs can only advance one revision once and feedback invalidates a prior decision", async (t) => {
  const p = repo(t);
  p.create();
  const b = await open(t, p);
  const initial = await b.job();
  assert.deepEqual(initial.actions, ["resume"]);
  assert.equal((await b.act(initial, "resume")).status, 200);
  const story = await b.job();
  assert.equal(story.notes.story, p.job().outputs.story.summary);
  assert.equal(
    (await b.post("/action", { revision: story.revision, action: "resume", step: "story" })).status,
    400,
  );
  const two = await Promise.all([b.act(story), b.act(story)]);
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
  assert.equal(p.job().stage, "approve-plan");
  assert.equal(p.job().history.filter((e) => e.action === "approved-story").length, 1);
  assert.equal(
    p.job().history.find((e) => e.action === "approved-story").approvalSource,
    "dashboard",
  );
  const plan = await b.job();
  assert.equal((await b.act(plan, "feedback", "Clarify the expected outcome.")).status, 200);
  assert.equal(p.job().stage, "approve-story");
  assert.equal((await b.act(story)).status, 409);
  assert.equal((await b.act(plan)).status, 409);
});

test("a repaired patch requires a new dashboard decision before checks and commit", async (t) => {
  const p = repo(
    t,
    {},
    {
      backend: { ...change, edits: [{ path: "app.mjs", before: "n = 1", after: "n = 3" }] },
      repair: { ...change, edits: [{ path: "app.mjs", before: "n = 3", after: "n = 2" }] },
    },
  );
  p.create();
  p.advance("run", "story", "plan");
  const b = await open(t, p);
  const first = await b.job();
  assert.match(first.diff, /n = 3/);
  assert.deepEqual(first.commands, p.job().config.checks);
  assert.equal((await b.act(first)).status, 200);
  const second = await b.job();
  assert.equal(second.step, "checks");
  assert.match(second.diff, /n = 2/);
  assert.equal((await b.act(first)).status, 409);
  const file = p.file("changes.patch");
  const original = read(file);
  write(file, "edited outside Fourline");
  assert.equal((await b.act(second)).status, 409);
  assert.equal((await b.act(await b.job())).status, 409);
  write(file, original);
  assert.equal((await b.act(second)).status, 200);
  const commit = await b.job();
  assert.equal(commit.step, "commit");
  assert.equal(commit.results[0].exit, 0);
  assert.equal(commit.reviewers[0].verdict, "pass");
  assert.equal((await b.act(commit)).status, 200);
  assert.equal(p.job().stage, "committed");
  assert.deepEqual((await b.job()).actions, []);
});

test("live board shows the delivery target and refuses a revised draft", async (t) => {
  const p = repo(t);
  p.git("remote", "add", "origin", "https://github.com/org/shop.git");
  p.create("two", "--auto-pr");
  p.advance("run", "story", "plan", "checks");
  const b = await open(t, p);
  const commit = await b.job();
  assert.equal(commit.step, "commit");
  assert.equal(commit.origin, "org/shop");
  assert.equal(commit.target, "main");
  assert.equal(commit.delivery.mode, "draft");
  assert.match(commit.body, /Acceptance criteria/);
  write(p.file("pull-request.md"), "Changed draft.");
  assert.equal((await b.act(commit)).status, 409);
  assert.equal(p.job().stage, "approve-commit");
});

test("live board discloses visual evidence destinations before running checks", async (t) => {
  const p = repo(t, {
    version: 2,
    roleProviders: { ui: "manual", ux: "manual", accessibility: "manual" },
    visual: { viewports: [{ width: 390, height: 844 }] },
  });
  p.create();
  p.advance("run", "story", "plan");
  const b = await open(t, p);
  const job = await b.job();
  assert.equal(job.step, "checks");
  assert.match(job.visual, /ui=manual/);
  assert.match(job.visual, /PNG/);
});

test("policy jobs are read only even if a dashboard client asks to resume", async (t) => {
  const p = repo(t, { version: 2, execution: { type: "docker", image: "fourline-test" } });
  p.create();
  // Simulate the pause before intake. An untrusted policy must never be enough to allow a click.
  const frozen = { ...p.job(), mode: "autonomous", policy: { fingerprint: "a".repeat(64) } };
  write(p.file("job.json"), frozen);
  const b = await open(t, p);
  const state = await b.job();
  assert.equal(state.mode, "autonomous");
  assert.match(state.isolation, /Docker fourline-test/);
  assert.deepEqual(state.actions, []);
  assert.equal((await b.act(state, "resume")).status, 409);
  assert.deepEqual(p.job(), frozen);
});
