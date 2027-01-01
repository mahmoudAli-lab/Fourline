// Repackage a verified GitHub release without rebuilding its executable or running its scripts.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const version = "0.7.0";
const digest = "da8833154af61a8d29dbad48d06a263f76edcde17eb89e4ada8fad6740bbc566";
const repo = "https://github.com/mahmoudAli-lab/Fourline";
const archiveName = `mahmoudali-lab-fourline-${version}.tgz`;
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

export function publicManifest(source) {
  if (
    source.name !== "@mahmoudali-lab/fourline" ||
    source.version !== version ||
    source.bin?.fourline !== "./dist/cli.js" ||
    source.type !== "module" ||
    Object.keys(source.dependencies ?? {}).length
  )
    throw new Error(
      "Unexpected Fourline release manifest. Check the version and runtime contract.",
    );
  return {
    name: "fourline",
    version,
    description:
      "An AI software factory for Claude Code, Codex and ChatGPT. Plan, build, test, repair and review code with 12 skills and an optional TypeScript CLI.",
    keywords: [
      "ai-software-factory",
      "ai-agents",
      "claude-code",
      "codex",
      "code-review",
      "developer-tools",
      "git-worktree",
      "cli",
      "agent-skills",
    ],
    license: source.license,
    homepage: repo + "#readme",
    bugs: { url: repo + "/issues" },
    repository: { type: "git", url: "git+" + repo + ".git" },
    type: source.type,
    engines: source.engines,
    bin: source.bin,
    files: source.files,
    publishConfig: { registry: "https://registry.npmjs.org/", access: "public" },
  };
}

export async function pack(path) {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Use npm run pack:npm with an optional local release archive.");
  const output = resolve(`fourline-${version}.tgz`);
  if (existsSync(output)) throw new Error(`Move the existing ${output} before packing again.`);
  let bytes;
  if (path) bytes = readFileSync(path);
  else {
    const res = await fetch(`${repo}/releases/download/v${version}/${archiveName}`, {
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok)
      throw new Error(
        `Release download failed (${res.status}). Pass the downloaded ${archiveName} after --.`,
      );
    bytes = Buffer.from(await res.arrayBuffer());
  }
  if (sha256(bytes) !== digest)
    throw new Error("Release SHA-256 mismatch. Stopped before extraction.");
  const tmp = mkdtempSync(join(tmpdir(), "fourline-npm-"));
  try {
    const cwd = join(tmp, "package");
    execFileSync("tar", ["-xzf", "-", "-C", tmp], { input: bytes });
    const manifest = join(cwd, "package.json");
    const pkg = publicManifest(JSON.parse(readFileSync(manifest, "utf8")));
    writeFileSync(manifest, JSON.stringify(pkg, null, 2) + "\n");
    writeFileSync(join(cwd, "README.md"), readFileSync(new URL("./NPM.md", import.meta.url)));
    execFileSync(
      process.execPath,
      [npm, "pack", "--offline", "--ignore-scripts", "--pack-destination", process.cwd()],
      { cwd, stdio: "inherit" },
    );
    console.log("SHA-256", sha256(readFileSync(output)), output);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await pack(process.argv[2]);
