import assert from "node:assert/strict";
import { existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { change, edit, json, read, repo, write } from "./support.mjs";

test("init preserves existing configuration, context, team rules and customized skills", (t) => {
  const p = repo(t);
  const original = read(p.config);
  const context = join(p.root, ".fourline", "context.md");
  write(context, "Rules for this project");
  for (const name of ["AGENTS.md", "CLAUDE.md"]) write(join(p.root, name), "Team rules");
  p.run("init", "--skills");
  for (const host of [".claude", ".agents"]) {
    for (const name of ["fourline", "fourline-adr", "fourline-handoff"]) {
      const file = join(p.root, host, "skills", name, "SKILL.md");
      assert.ok(read(file).includes("name: " + name + "\n"));
    }
  }
  const custom = join(p.root, ".agents", "skills", "fourline", "SKILL.md");
  write(custom, "Custom guide");
  p.run("init", "--profile", "dotnet", "--provider", "codex", "--skills");
  assert.equal(read(custom), "Custom guide");
  assert.equal(read(p.config), original);
  assert.equal(read(context), "Rules for this project");
  for (const name of ["AGENTS.md", "CLAUDE.md"]) assert.equal(read(join(p.root, name)), "Team rules");
});

test("invalid configurations fail before allocating a job", (t) => {
  const p = repo(t);
  const original = json(p.config);
  p.run("doctor");
  for (const change of [
    { version: 2 },
    { checks: [] },
    { checks: [[]] },
    { checks: ["npm test"] },
    { checks: [["npm", " "]] },
    { roleProviders: { review: "bad" } },
    { roleProviders: { ghost: "manual" } },
    { provider: "unknown" },
    { provider: "command", command: [] },
    { timeoutSeconds: 0 },
    { timeoutSeconds: 1.5 },
    { maxRepairs: 6 },
    { maxRepairs: true },
    { shareFailureOutput: "true" },
    { protected: [42] },
    { securityGlobs: "bad" },
    { protectExisting: [""] },
  ]) {
    write(p.config, { ...original, ...change });
    p.fail("new", "invalid", "Task");
    assert.ok(!existsSync(p.file("job.json", "invalid")), JSON.stringify(change));
  }
  write(p.config, original);
  assert.deepEqual(JSON.parse(p.run("status", "--json")), []);
});

test("job IDs and private or invalid input paths cannot create jobs", (t) => {
  const p = repo(t);
  for (const id of ["../escape", "/abs", "bad job", "-opt", "", "a".repeat(49), "con", "com1"]) {
    p.fail("new", id, "Task");
  }
  write(join(p.root, ".env"), "private");
  p.git("add", ".env");
  p.git("commit", "-m", "Private fixture");
  for (const file of [".env", ".fourline/config.json", "C:/bad", "/tmp/file", "../x", "..\\x"]) {
    p.fail("new", "leak", "Read file", "--include", file);
  }
  assert.deepEqual(JSON.parse(p.run("status", "--json")), []);
  assert.equal(p.git("branch", "--list", "fourline/*"), "");
});

test("source paths cannot follow a directory symlink", (t) => {
  const p = repo(t);
  try {
    symlinkSync(p.space, join(p.root, "redirect"), process.platform === "win32" ? "junction" : "dir");
  } catch (e) {
    if (["EPERM", "EACCES", "ENOSYS"].includes(e.code)) return t.skip("Symlinks unavailable");
    throw e;
  }
  assert.match(
    p.fail("new", "leak", "Read file", "--include", "redirect/responses.json"),
    /symlink|link/i,
  );
  assert.deepEqual(JSON.parse(p.run("status", "--json")), []);
});

test("job creation pins tracked HEAD, source text and config despite local edits", (t) => {
  const p = repo(t, { provider: "manual" });
  write(join(p.root, "app.mjs"), "export const n = 100;\n");
  p.create();
  p.configure({ checks: [["changed"]] });
  p.fail("new", "two", "Conflict");
  assert.equal(p.advance("run").waiting, "intake");
  const prompt = read(p.file("prompt.md"));
  assert.match(prompt, /n = 1;/);
  assert.doesNotMatch(prompt, /n = 100/);
  assert.deepEqual(p.job().config.checks, [[process.execPath, "check.mjs"]]);
  assert.equal(p.git("branch", "--show-current"), "main");
  assert.match(read(join(p.root, "app.mjs")), /n = 100/);
});

test("invalid edit batches leave both index and source untouched, then allow valid sequential edits", (t) => {
  const p = repo(t, { roleProviders: { backend: "manual" } });
  p.create();
  const { worktree, tree } = p.advance("run", "story", "plan");
  const source = join(worktree, "app.mjs");
  const rejected = [
    "ignored.txt",
    "infra/secret",
    "a/../outside",
    "deploy/prod.sh",
    ".GIT/config",
    ".github/workflows/build.yml",
    "a/.SSH/id_rsa",
    "key.pem",
    ".fourline/config.json",
    "src/nul.txt",
    "file:stream",
    "a/.env.local",
    "a//b",
    "b/./a",
    "foo.",
    "foo ",
  ].map((path) => ({ path, before: null, after: "bad" }));
  rejected.push({ ...edit, before: "missing" }, { ...edit, before: null }, { ...edit, before: "n" });
  for (const invalid of rejected) {
    p.respond({ ...change, edits: [edit, invalid] }, false);
    assert.equal(read(source), "export const n = 1;\n", invalid.path);
    assert.equal(p.job().waiting, "backend");
  }
  assert.equal(p.gitAt(worktree, "write-tree"), tree);
  assert.equal(p.gitAt(worktree, "status", "--porcelain"), "");
  const path = "src/hello there.mjs";
  p.respond({
    ...change,
    edits: [edit, { path, before: null, after: "// v = 1\n" }, { path, before: "1", after: "$&2" }],
  });
  assert.equal(p.job().stage, "approve-checks");
  assert.deepEqual(p.job().touched, ["app.mjs", path]);
  assert.equal(read(join(worktree, path)), "// v = $&2\n");
  assert.ok(!existsSync(join(p.root, "src")));
});

test("protectExisting matches the base revision and permits adding and revising a new file", (t) => {
  const p = repo(t, {
    protectExisting: ["[!z]*.mjs"],
    roleProviders: { backend: "manual", tests: "manual" },
  });
  p.create();
  p.advance("run", "story", "plan");
  assert.match(p.respond(change, false), /protect/i);
  const path = "tests/new.mjs";
  p.respond({ ...change, edits: [{ path, before: null, after: "// one\n" }] });
  p.respond({ ...change, edits: [{ path, before: "one", after: "two" }] });
  assert.deepEqual(p.job().touched, [path]);
  assert.equal(read(join(p.job().worktree, path)), "// two\n");
});

test("a project check cannot modify tracked files and still obtain verification", (t) => {
  const p = repo(t, {
    checks: [["{node}", "-e", "require('node:fs').writeFileSync('app.mjs', 'drift')"]],
  });
  p.create();
  p.advance("run", "story", "plan");
  assert.match(p.fail("approve", "two", "checks"), /changed outside|worktree/i);
  assert.equal(read(join(p.job().worktree, "app.mjs")), "drift");
  assert.ok(!p.job().verifiedTree);
  p.fail("approve", "two", "commit");
});

test("commit approval refuses unstaged, staged and untracked drift after review", (t) => {
  const p = repo(t);
  p.create();
  const { worktree, base } = p.advance("run", "story", "plan", "checks");
  write(join(worktree, "app.mjs"), "export const n = 3;\n");
  assert.match(p.fail("approve", "two", "commit"), /changed outside|worktree/i);
  p.gitAt(worktree, "add", "app.mjs");
  assert.match(p.fail("approve", "two", "commit"), /changed outside|worktree/i);
  write(join(worktree, "app.mjs"), "export const n = 2;\n");
  p.gitAt(worktree, "add", "app.mjs");
  write(join(worktree, "unrelated.txt"), "unreviewed");
  assert.match(p.fail("approve", "two", "commit"), /changed outside|worktree/i);
  assert.equal(p.gitAt(worktree, "rev-parse", "HEAD"), base);
});

test("checks receive ordinary environment values but no provider or deployment credentials", (t) => {
  const keys = [
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "GH_TOKEN",
    "AZURE_CONFIG_DIR",
    "AWS_REGION",
    "SAMPLE_PASSWORD",
    "SAMPLE_SECRET",
    "SAMPLE_TOKEN",
    "GOOGLE_APPLICATION_CREDENTIALS",
  ];
  const script = `
    const assert = require('node:assert/strict');
    assert.equal(process.env.FIXTURE_OK, 'yes');
    for (const name of ${JSON.stringify(keys)}) assert.ok(!Object.hasOwn(process.env, name), name);
  `;
  const p = repo(t, { checks: [["{node}", "-e", script]] });
  for (const key of keys) p.env[key] = "fixture";
  p.env.FIXTURE_OK = "yes";
  p.create();
  assert.equal(p.advance("run", "story", "plan", "checks").stage, "approve-commit");
  assert.equal(p.job().checkSummary[0].exit, 0);
});
