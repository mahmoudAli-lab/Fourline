import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

export const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const adapter = fileURLToPath(new URL("./fixtures/reply.mjs", import.meta.url));

export const intake = { decision: "accept", area: "backend", risk: "low", summary: "Change n." };
export const edit = { path: "app.mjs", before: "n = 1", after: "n = 2" };
export const change = { summary: "Increase n by one.", edits: [edit] };
export const skip = { summary: "Already covered.", edits: [] };
export const pass = { verdict: "pass", summary: "Verified the constant and assertion." };
const replies = {
  intake,
  story: "AC1. n equals two.",
  plan: "Change app.mjs.",
  backend: change,
  frontend: skip,
  tests: skip,
  repair: skip,
  review: pass,
  security: pass,
  accessibility: pass,
  ui: pass,
  ux: pass,
};

export const read = (path) => readFileSync(path, "utf8");
export const json = (path) => JSON.parse(read(path));
export const write = (path, value) =>
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));

export function offline(p, data) {
  // Ensure even hosts with the real provider CLIs installed use the test doubles.
  for (const name of ["gh", "claude", "codex"]) {
    write(join(p.space, name + (process.platform === "win32" ? ".exe" : "")), "");
  }
  const fixture = new URL("./fixtures/offline.mjs", import.meta.url);
  Object.assign(p.env, {
    PATH: p.space + delimiter + p.env.PATH,
    NODE_OPTIONS: "--import=" + fixture.href,
    FIXTURE_TRACE: join(p.space, "calls.jsonl"),
    FIXTURE_DATA: join(p.space, "fixture.json"),
  });
  write(p.env.FIXTURE_TRACE, "");
  write(p.env.FIXTURE_DATA, data);
  return () =>
    read(p.env.FIXTURE_TRACE)
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
}

export function sandbox(t) {
  const space = realpathSync(mkdtempSync(join(tmpdir(), "fourline-")));
  t.after(() => rmSync(space, { recursive: true, force: true, maxRetries: 5 }));

  // Keep subprocesses independent of the developer's credentials, Git config,
  // repository, NODE_OPTIONS and the parent node:test process.
  const env = {
    HOME: space,
    USERPROFILE: space,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "file",
    GIT_TERMINAL_PROMPT: "0",
    NO_COLOR: "1",
    LC_ALL: "C",
  };
  for (const key of ["PATH", "PATHEXT", "SystemRoot", "ComSpec", "WINDIR", "TEMP", "TMP", "TMPDIR"]) {
    if (process.env[key]) env[key] = process.env[key];
  }

  function execute(cwd, executable, args, success) {
    const { error, signal, status, stdout, stderr } = spawnSync(executable, args, {
      cwd,
      env,
      encoding: "utf8",
      timeout: 60_000,
      windowsHide: true,
    });
    assert.ifError(error);
    assert.equal(signal, null);
    const diagnostic = [executable, ...args].join(" ") + "\n" + stdout + stderr;
    if (success) assert.equal(status, 0, diagnostic);
    else assert.ok(status > 0, diagnostic);
    return success ? stdout : stdout + stderr;
  }

  const gitAt = (cwd, ...args) => execute(cwd, "git", args, true).trimEnd();
  const runAt = (cwd, ...args) => execute(cwd, process.execPath, [cli, ...args], true);
  const failAt = (cwd, ...args) => execute(cwd, process.execPath, [cli, ...args], false);
  return { space, env, gitAt, runAt, failAt };
}

export function repo(t, settings = {}, answers = {}) {
  const box = sandbox(t);
  const { space, gitAt, runAt, failAt } = box;
  const root = join(space, "shop with spaces");
  const data = join(root, ".git", "fourline");
  const config = join(root, ".fourline", "config.json");
  const responses = join(space, "responses.json");
  const replyFile = join(space, "manual reply.txt");
  const run = (...args) => runAt(root, ...args);
  const fail = (...args) => failAt(root, ...args);
  const git = (...args) => gitAt(root, ...args);
  const configure = (options) => write(config, { ...json(config), ...options });
  const file = (name, id = "two") => join(data, "jobs", id, name);
  const job = (id) => json(file("job.json", id));
  const create = (id = "two", ...args) =>
    run("new", id, "Change n to two", "--include", "app.mjs", ...args);
  function respond(value, success = true) {
    write(replyFile, value);
    return (success ? run : fail)("respond", "two", replyFile);
  }
  function advance(...steps) {
    for (const step of steps) {
      if (step === "run") run("run", "two");
      else run("approve", "two", step);
    }
    return job();
  }

  mkdirSync(root);
  git("init", "-b", "main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Tests");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  write(join(root, "app.mjs"), "export const n = 1;\n");
  write(
    join(root, "check.mjs"),
    "import {n} from './app.mjs';\nimport assert from 'node:assert/strict';\nassert.equal(n, 2);\n",
  );
  write(join(root, ".gitignore"), "ignored.txt\n");
  write(responses, { ...replies, ...answers });
  run("init", "--profile", "node");
  configure({
    provider: "command",
    command: [process.execPath, adapter, responses],
    checks: [[process.execPath, "check.mjs"]],
    ...settings,
  });
  git("add", ".");
  git("commit", "-m", "Base");

  return {
    ...box,
    root,
    config,
    data,
    responses,
    run,
    fail,
    git,
    configure,
    file,
    job,
    create,
    respond,
    advance,
  };
}
