import { execFile, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { requireThat } from "./model.js";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const read = (file: string) =>
  new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file));
export const asset = (name: string) => read(join(root, "assets", name));
export const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
export const now = () => new Date().toISOString();
export const clean = (s: string) =>
  s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");
export const message = (err: unknown) => clean(err instanceof Error ? err.message : String(err));
export const stat = (p: string) => lstatSync(p, { throwIfNoEntry: false });
export const duration = (start: number) =>
  +(Math.max(performance.now() - start, 0) / 1000).toFixed(2);
export function atomic(path: string, value: string, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = join(dirname(path), ".tmp-" + randomUUID());
  try {
    writeFileSync(temp, value, { flag: "wx", mode, flush: true });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

// Exclusive create is portable. Never infer that a lock is abandoned just from its age.
export async function locked<T>(path: string, action: () => T | Promise<T>): Promise<T> {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const owner = json({ pid: process.pid, acquired: now(), token: randomUUID() });
  try {
    writeFileSync(path, owner, { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    throw new Error(
      "Another process holds " + path + ". Check the owner before removing a stale lock.",
    );
  }
  try {
    return await action();
  } finally {
    if (existsSync(path) && read(path) === owner) rmSync(path);
  }
}

export function childEnv() {
  const keys =
    /^(NODE_TEST_CONTEXT$|OPENAI_|ANTHROPIC_|CLAUDE_CODE_|CODEX_|GITHUB_|GH_|GIT_CONFIG_|AWS_|AZURE_|GOOGLE_APPLICATION_CREDENTIALS)|(_TOKEN|_API_KEY|_PASSWORD|_SECRET)$/i;
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !keys.test(k)));
}
export function expand(args: string[]) {
  return args.map((a) =>
    a === "{node}"
      ? process.execPath
      : a === "{python}"
        ? process.platform === "win32"
          ? "python"
          : "python3"
        : a,
  );
}
export function which(name: string, cwd: string) {
  const dirs =
    isAbsolute(name) || /[/\\]/.test(name) ? [""] : (process.env.PATH ?? "").split(delimiter);
  const suffixes = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const dir of dirs)
    for (const suffix of suffixes) {
      const file = resolve(cwd, dir, name + suffix);
      try {
        accessSync(file, constants.X_OK);
        if (!stat(file)?.isDirectory()) return file;
      } catch {}
    }
}
// Run common Windows npm shims via Node so no user-controlled argument is interpreted by cmd.exe.
function commandLine(args: string[], cwd: string) {
  const [name, ...tail] = expand(args);
  if (process.platform !== "win32") return [name, ...tail];
  const file = which(name, cwd);
  if (!file?.toLowerCase().endsWith(".cmd")) return [file ?? name, ...tail];
  const targets: Record<string, string> = {
    npm: "npm/bin/npm-cli.js",
    npx: "npm/bin/npx-cli.js",
    codex: "@openai/codex/bin/codex.js",
    claude: "@anthropic-ai/claude-code/cli.js",
  };
  const key = name.toLowerCase().replace(/\.cmd$/, "");
  if (Object.hasOwn(targets, key)) {
    for (const dir of [
      join(dirname(file), "node_modules"),
      dirname(dirname(file)),
      join(dirname(process.execPath), "node_modules"),
    ]) {
      const entry = join(dir, targets[key]);
      if (existsSync(entry)) return [process.execPath, entry, ...tail];
    }
  }
  throw new Error(
    "For Windows command shims configure the executable and script path explicitly: " + name,
  );
}
// Keep stdin private and the event loop free while other reviewers run.
export function executeProvider(args: string[], cwd: string, input: string, timeout: number) {
  const [name, ...tail] = commandLine(args, cwd);
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      name,
      tail,
      {
        cwd,
        encoding: "utf8",
        shell: false,
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
        timeout: timeout * 1000,
        killSignal: "SIGKILL",
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        const reason = error.killed
          ? "timed out or stopped after the configured limit"
          : "failed (" + (error.code ?? error.signal) + "). " + clean(stderr.trim().slice(-1400));
        reject(new Error(args[0] + " " + reason));
      },
    );
    // A provider can exit without reading stdin. Let its exit status decide the result.
    child.stdin
      ?.on("error", (e: NodeJS.ErrnoException) => {
        if (e.code !== "EPIPE") reject(e);
      })
      .end(input);
  });
}
export function execute(
  args: string[],
  cwd: string,
  opts: {
    input?: string;
    env?: NodeJS.ProcessEnv;
    timeout?: number;
    check?: boolean;
  } = {},
) {
  const [name, ...tail] = commandLine(args, cwd);
  const result = spawnSync(name, tail, {
    cwd,
    env: opts.env,
    input: opts.input,
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    timeout: (opts.timeout ?? 120) * 1000,
    killSignal: "SIGKILL",
  });
  if (result.error) {
    const reason =
      (result.error as NodeJS.ErrnoException).code === "ETIMEDOUT"
        ? "timed out after " + opts.timeout + "s"
        : "cannot start: " + message(result.error);
    throw new Error(args[0] + " " + reason);
  }
  const code = result.status ?? -1,
    stdout = result.stdout ?? "",
    stderr = result.stderr ?? "";
  requireThat(
    !code || opts.check === false,
    args[0] + " exited " + code + ". " + clean((stderr || stdout).trim().slice(-1400)),
  );
  return { code, stdout, stderr };
}
export function git(cwd: string, ...args: string[]) {
  return execute(["git", "--no-pager", ...args], cwd).stdout.replace(/[\r\n]+$/, "");
}
