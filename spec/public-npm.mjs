// Exercise the actual npx lookup and install with no public name or credentials needed.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const archive = resolve(process.argv[2] ?? `fourline-${version}.tgz`);
const bytes = readFileSync(archive);
const pkg = JSON.parse(
  execFileSync("tar", ["-xOzf", archive, "package/package.json"], { encoding: "utf8" }),
);
assert.equal(pkg.name, "fourline");
assert.equal(pkg.version, version);
assert.ok(["./dist/cli.js", "dist/cli.js"].includes(pkg.bin.fourline));
assert.equal(pkg.scripts, undefined);
assert.equal(pkg.dependencies, undefined);
assert.equal(pkg.publishConfig.registry, "https://registry.npmjs.org/");
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "fourline-registry-")));
let served = false;
const registry = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/fourline") {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        name: pkg.name,
        "dist-tags": { latest: pkg.version },
        versions: {
          [pkg.version]: {
            ...pkg,
            dist: {
              tarball: base + "/cli.tgz",
              integrity: "sha512-" + createHash("sha512").update(bytes).digest("base64"),
            },
          },
        },
      }),
    );
  } else if (req.method === "GET" && req.url === "/cli.tgz") {
    served = true;
    res.end(bytes);
  } else res.writeHead(404).end();
});
await new Promise((ok, fail) => registry.once("error", fail).listen(0, "127.0.0.1", ok));
const base = "http://127.0.0.1:" + registry.address().port;
try {
  const npx = join(dirname(realpathSync(process.env.npm_execpath)), "npx-cli.js");
  const { stdout } = await promisify(execFile)(process.execPath, [npx, "fourline", "demo"], {
    cwd,
    timeout: 90000,
    env: {
      ...process.env,
      TMPDIR: cwd,
      TEMP: cwd,
      TMP: cwd,
      npm_config_registry: base,
      npm_config_cache: join(cwd, "cache"),
      npm_config_userconfig: join(cwd, "empty.npmrc"),
      npm_config_yes: "true",
      npm_config_audit: "false",
      npm_config_fund: "false",
      npm_config_ignore_scripts: "true",
      npm_config_update_notifier: "false",
    },
  });
  assert.ok(served, "Expected a fresh install from the test registry");
  const repo = stdout.match(/^Demo repo +(.+?)\s*$/m)?.[1];
  const dashboard = fileURLToPath(stdout.match(/^Dashboard +(file:.*)$/m)[1].trim());
  const job = JSON.parse(
    readFileSync(join(repo, ".git", "fourline", "jobs", "token-budget", "job.json"), "utf8"),
  );
  assert.equal(job.stage, "committed");
  assert.deepEqual(
    job.history.filter((e) => e.action === "checks").map((e) => e.passed),
    [false, true],
  );
  assert.equal(
    execFileSync("git", ["rev-parse", job.branch + "^{tree}"], {
      cwd: repo,
      encoding: "utf8",
    }).trim(),
    job.verifiedTree,
  );
  assert.match(readFileSync(dashboard, "utf8"), /token-budget/);
  console.log(
    `npx fourline demo passed with ${pkg.name}@${pkg.version} from a temporary registry. Failed check, repair, verified commit and dashboard confirmed.`,
  );
} finally {
  registry.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
}
