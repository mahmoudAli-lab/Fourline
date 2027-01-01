// Optional browser smoke test. Install Playwright in the Fourline checkout and
// its Chromium binary, or supply CHROME_BIN. No hosted model is used.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { repo, write } from "./support.mjs";
import { Project } from "../dist/project.js";
import { beginVisual, visualPrompt } from "../dist/visual.js";

const script = fileURLToPath(new URL("../examples/browser-check.mjs", import.meta.url));
test("Chromium captures a responsive retry flow and rejects overflow and broken keyboard recovery", (t) => {
  const viewports = [
    { width: 390, height: 844 },
    { width: 1280, height: 720 },
  ];
  const p = repo(t, {
    version: 2,
    visual: { viewports },
    roleProviders: { accessibility: "manual" },
    checks: [[process.execPath, script]],
  });
  const button =
    "<button onclick=\"document.querySelector('output').value='Saved'\">Retry</button><output></output>";
  const project = new Project(p.root);
  function exercise(id, html) {
    write(join(p.root, "index.html"), "<!doctype html>" + html);
    p.git("add", "index.html");
    p.git("commit", "-m", id);
    p.create(id);
    const job = p.job(id);
    const capture = beginVisual(project, job);
    const result = spawnSync(process.execPath, [script], {
      cwd: job.worktree,
      env: { ...process.env, ...capture.env },
      encoding: "utf8",
      timeout: 30000,
    });
    assert.ifError(result.error);
    return { result, job, capture };
  }
  const { result, job, capture } = exercise("valid", button);
  assert.equal(result.status, 0, result.stderr);
  capture.finish();
  assert.equal(visualPrompt(job, "ui").screens.length, 2);
  assert.match(visualPrompt(job, "ux").screens[0].interactions.join(" "), /Retry displayed Saved/);
  const overflow = exercise("overflow", '<div style="width:650px">Example</div>' + button);
  assert.notEqual(overflow.result.status, 0);
  assert.match(overflow.result.stderr, /Horizontal overflow at 390px/);
  const broken = exercise("broken", button.replace("Saved", "Still waiting"));
  assert.notEqual(broken.result.status, 0);
  assert.match(broken.result.stderr, /Saved/);
});
