import test from "node:test";
import assert from "node:assert/strict";
import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beginVisual, visualPrompt } from "../dist/visual.js";
import { Project } from "../dist/project.js";
import { offline, pass, read, repo, write } from "./support.mjs";

// Two different one-pixel, 8-bit RGBA screenshots for offline integrity tests.
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPgEpH7DwABpAE8k4sOtwAAAABJRU5ErkJggg==";
const other =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNwE5H7DwAClAF4AjRd6gAAAABJRU5ErkJggg==";
const visual = { viewports: [{ width: 1, height: 1 }] };
const captureScript = `
  const fs = require("node:fs"), path = require("node:path")
  const write = (name, value) => fs.writeFileSync(path.join(process.env.FOURLINE_VISUAL_DIR, name), value)
  write("viewport-0.png",Buffer.from("${png}","base64"))
  write("manifest.json",JSON.stringify({
    capture:process.env.FOURLINE_VISUAL_CAPTURE,
    frames:JSON.parse(process.env.FOURLINE_VISUAL_VIEWPORTS).map(v=>({...v,interactions:["Retry saved"]}))
  }))
`;
function setup(t, provider = "manual") {
  const p = repo(t, {
    version: 2,
    visual,
    roleProviders: { accessibility: provider },
    maxRepairs: 0,
  });
  const script = join(p.space, "capture.cjs");
  write(script, captureScript);
  p.configure({
    checks: [
      [process.execPath, "check.mjs"],
      [process.execPath, script],
    ],
  });
  return { ...p, script };
}

test("manual UI, UX and accessibility require fresh evidence through commit", (t) => {
  const p = setup(t);
  p.create();
  const job = p.advance("run", "story", "plan", "checks");
  assert.equal(job.waiting, "accessibility");
  assert.equal(job.visual.tree, job.tree);
  assert.equal(job.visual.round, job.round);
  assert.deepEqual(job.visual.command, [process.execPath, p.script]);
  assert.equal(visualPrompt(job, "review"), undefined);
  for (const role of ["accessibility", "ui", "ux"]) {
    assert.equal(p.job().waiting, role);
    const prompt = read(p.file("prompt.md"));
    assert.match(prompt, /Retry saved/);
    assert.match(prompt, /viewport-0.png/);
    assert.ok(prompt.includes(job.visual.capture));
    assert.ok(!prompt.includes(png));
    p.respond(pass);
  }
  assert.equal(p.job().stage, "approve-commit");
  const file = p.file("visual-" + job.visual.capture + "/viewport-0.png");
  writeFileSync(file, Buffer.from(other, "base64"));
  assert.match(p.fail("approve", "two", "commit"), /evidence changed/);
  writeFileSync(file, Buffer.from(png, "base64"));
  assert.equal(p.advance("commit").stage, "committed");
});

test("capture rejects stale, missing, invalid, wrongly sized and linked artifacts", (t) => {
  const p = setup(t);
  p.create();
  const job = p.job();
  const capture = beginVisual(new Project(p.root), job);
  const dir = capture.env.FOURLINE_VISUAL_DIR;
  const manifest = join(dir, "manifest.json");
  const file = join(dir, "viewport-0.png");
  const frame = { width: 1, height: 1, interactions: ["Retry saved"] };
  const id = capture.env.FOURLINE_VISUAL_CAPTURE;
  write(manifest, { capture: "old", frames: [frame] });
  assert.throws(capture.finish, /stale/);
  write(manifest, { capture: id, frames: [{ ...frame, interactions: [] }] });
  assert.throws(capture.finish, /Missing interactions/);
  write(manifest, { capture: id, frames: [frame] });
  assert.throws(capture.finish, /regular browser artifact/);
  linkSync(p.script, file);
  assert.throws(capture.finish, /regular browser artifact/);
  rmSync(file);
  writeFileSync(file, Buffer.from(png, "base64").subarray(0, 60));
  assert.throws(capture.finish, /Invalid browser PNG/);
  writeFileSync(file, Buffer.from(png, "base64"));
  job.config.visual.viewports[0].width = 2;
  write(manifest, { capture: id, frames: [{ ...frame, width: 2 }] });
  assert.throws(capture.finish, /Invalid browser PNG/);
  job.config.visual.viewports[0].width = 1;
  write(manifest, { capture: id, frames: [frame] });
  capture.finish();
  assert.throws(() => visualPrompt({ ...job, round: 2 }, "ui"), /stale/);
  assert.throws(() => visualPrompt({ ...job, tree: "different" }, "ui"), /stale/);
  job.config.checks.at(-1).push("changed");
  assert.throws(() => visualPrompt(job, "ux"), /stale/);
});

test("a successful process that omits its evidence fails the approved check", (t) => {
  const p = setup(t);
  write(p.script, "");
  p.create();
  p.advance("run", "story", "plan");
  p.fail("approve", "two", "checks");
  assert.equal(p.job().stage, "blocked");
  assert.equal(p.job().visual, undefined);
  assert.match(read(p.file("checks-1.log")), /manifest.json/);
});

for (const provider of ["openai", "anthropic"]) {
  test(
    provider + " requires explicit consent and attaches images only for specialist reviews",
    (t) => {
      const p = setup(t, provider);
      const openai = provider === "openai";
      const text = JSON.stringify(pass);
      const calls = offline(p, {
        response: openai
          ? {
              status: "completed",
              output: [{ type: "message", content: [{ type: "output_text", text }] }],
            }
          : { stop_reason: "end_turn", content: [{ type: "text", text }] },
      });
      p.env[provider.toUpperCase() + "_API_KEY"] = "mock";
      p.env[provider.toUpperCase() + "_MODEL"] = "mock-vision";
      p.create();
      p.advance("run", "story", "plan");
      p.env.FOURLINE_VISUAL_SHARE = openai ? "anthropic" : "openai";
      assert.match(p.fail("approve", "two", "checks"), /Screenshot sharing is off/);
      assert.equal(calls().length, 0);
      p.env.FOURLINE_VISUAL_SHARE = provider;
      assert.equal(p.advance("run").stage, "approve-commit");
      assert.equal(calls().length, 3);
      const roles = [];
      for (const { body } of calls()) {
        const [prompt, image] = (openai ? body.input : body.messages)[0].content;
        roles.push(prompt.text.match(/role: (\w+)/)[1]);
        assert.match(prompt.text, /Retry saved/);
        if (openai) assert.equal(image.image_url, "data:image/png;base64," + png);
        else assert.deepEqual(image.source, { type: "base64", media_type: "image/png", data: png });
      }
      assert.deepEqual(roles.sort(), ["accessibility", "ui", "ux"]);
      for (const name of ["job.json", "pull-request.md", "prompt-ui.md"])
        assert.ok(!readFileSync(p.file(name), "utf8").includes(png));
    },
  );
}
