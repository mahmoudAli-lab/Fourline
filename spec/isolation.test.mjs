import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { validateExecution } from "../dist/isolation.js";
import { offline, read, repo, write } from "./support.mjs";

const execution = {
  type: "docker",
  image: "node:24-bookworm-slim",
  memoryMb: 768,
  cpus: 0.5,
  pids: 80,
};
const checks = [
  ["{node}", "check.mjs", "spaces ; not a shell"],
  ["{python}", "-V"],
];

test("a Docker approval runs only staged source with explicit limits and no host fallback", (t) => {
  const p = repo(t, { version: 2, execution, checks });
  const calls = offline(p, {});
  p.create();
  p.advance("run", "story", "plan");
  assert.deepEqual(calls(), []);
  assert.match(p.run("show", "two"), /Docker.*network off.*768/);
  p.configure({ version: 1, execution: undefined });
  p.advance("checks", "commit");
  const trace = calls(),
    docker = trace.filter((x) => x.cmd === "docker");
  const args = docker.find((x) => x.args[0] === "run").args;
  for (const arg of [
    "--pull=never",
    "--read-only",
    "--cap-drop=ALL",
    "--network=none",
    "--user=65532:65532",
    "--pids-limit=80",
    "--cpus=0.5",
    "--memory=768m",
    "--memory-swap=768m",
    "--security-opt=no-new-privileges",
  ])
    assert.ok(args.includes(arg), arg);
  const snapshot = trace.find((c) => c.cmd === "snapshot");
  assert.match(snapshot.source, /n = 2/);
  assert.equal(existsSync(snapshot.folder), false);
  assert.equal(
    args[args.indexOf("--mount") + 1],
    "type=bind,src=" + snapshot.folder + ",dst=/input,readonly",
  );
  assert.ok(!args.join(" ").includes(p.job().worktree));
  assert.ok(!args.includes("--privileged"));
  assert.deepEqual(
    docker
      .filter((c) => c.args[0] === "exec" && !c.args.includes("-i"))
      .slice(1)
      .map((c) => c.args.slice(2)),
    [
      ["node", "check.mjs", "spaces ; not a shell"],
      ["python3", "-V"],
    ],
  );
  assert.equal(docker.at(-1).args[0], "rm");
  assert.equal(docker.at(-1).args.at(-1), args[args.indexOf("--name") + 1]);
});

test("infrastructure errors and changes inside Docker block approval and require explicit recheck", (t) => {
  const p = repo(t, { version: 2, execution, checks });
  const calls = offline(p, { dockerFail: "run" });
  p.create();
  p.advance("run", "story", "plan");
  p.fail("approve", "two", "checks");
  assert.equal(p.job().stage, "blocked");
  assert.equal(p.job().round, 1);
  assert.match(read(p.file("checks-1.log")), /simulated Docker failure/);
  assert.equal(calls().at(-1).args[0], "rm");
  assert.ok(!p.job().outputs.repair);
  write(p.env.FIXTURE_DATA, { dockerFail: "sha256sum" });
  p.run("recheck", "two");
  p.fail("approve", "two", "checks");
  assert.equal(p.job().stage, "blocked");
  p.fail("approve", "two", "commit");
  write(p.env.FIXTURE_DATA, {});
  p.run("recheck", "two");
  assert.equal(p.advance("checks").stage, "approve-commit");
});
test("Docker never accepts arbitrary daemon flags, networking, invalid limits or unknown modes", () => {
  for (const bad of [
    { image: "--privileged" },
    { network: "host" },
    { pids: -1 },
    { cpus: 0 },
    { volumes: ["/"] },
    { memoryMb: 1.75 },
    { type: "unknown" },
  ]) {
    assert.throws(() => validateExecution({ ...execution, ...bad }));
  }
  validateExecution(execution);
});

test("version one cannot silently opt into execution or spending policy", (t) => {
  const p = repo(t, { execution, checks });
  assert.match(p.fail("new", "bad", "Task"), /version to 2/);
  p.configure({ version: 2, execution, usgae: {} });
  assert.match(p.fail("new", "bad", "Task"), /Unknown version 2/);
  p.configure({ usgae: undefined });
  p.create();
  assert.equal(p.job().version, 2);
  const saved = p.job();
  write(p.file("job.json"), { ...saved, version: 1 });
  p.fail("run", "two");
});
