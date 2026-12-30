// Explicit integration test. Start with a local Linux Docker daemon and
// docker pull node:24-bookworm-slim. The normal offline suite needs neither.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { read, repo, write } from "./support.mjs";

const execution = {
  type: "docker",
  image: "node:24-bookworm-slim",
  cpus: 1,
  memoryMb: 512,
  pids: 64,
};
test("isolated checks see the staged edit and share only disposable build outputs", (t) => {
  const check = `
 const fs=require("node:fs"), assert=require("node:assert/strict");
 assert.equal(process.getuid(),65532);
 assert.equal(process.env.FOURLINE_HOST_ONLY,undefined);
 assert.ok(Object.keys(require("node:os").networkInterfaces()).every(n=>n==="lo"));
 for(const name of [".git",".env",".fourline","ignored.txt","/var/run/docker.sock"])assert.ok(!fs.existsSync(name),name);
 assert.throws(()=>fs.writeFileSync("/input/app.mjs","changed"));
 assert.throws(()=>fs.writeFileSync("/cannot-write-here","changed"));
 fs.writeFileSync("build.txt","created");
 `;
  const p = repo(t, {
    version: 2,
    execution,
    checks: [
      ["{node}", "-e", check],
      [
        "node",
        "-e",
        "require('node:assert/strict').equal(require('node:fs').readFileSync('build.txt','utf8'),'created')",
      ],
      ["node", "check.mjs"],
    ],
  });
  write(join(p.root, ".env"), "FOURLINE_SYNTHETIC=true");
  p.git("add", ".env");
  p.git("commit", "-m", "Synthetic exclusion marker");
  p.env.FOURLINE_HOST_ONLY = "visible-only-on-host";
  assert.match(p.run("doctor"), /Docker/);
  p.create();
  const planned = p.advance("run", "story", "plan");
  write(join(planned.worktree, "ignored.txt"), "excluded");
  try {
    p.advance("checks");
  } catch (error) {
    assert.fail(String(error) + "\n" + read(p.file("checks-1.log")));
  }
  assert.equal(p.job().stage, "approve-commit");
  assert.equal(p.job().checkSummary.length, 3);
  assert.equal(existsSync(join(planned.worktree, "build.txt")), false);
});
test("a successful command cannot claim verification after rewriting source", (t) => {
  const p = repo(t, {
    version: 2,
    execution,
    checks: [["node", "-e", "require('node:fs').writeFileSync('app.mjs','altered')"]],
  });
  p.create();
  p.advance("run", "story", "plan");
  p.fail("approve", "two", "checks");
  assert.equal(p.job().stage, "blocked");
  assert.match(read(p.file("checks-1.log")), /modified or removed/);
  assert.match(read(join(p.job().worktree, "app.mjs")), /n = 2/);
});
