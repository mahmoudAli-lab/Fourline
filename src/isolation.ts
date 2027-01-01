import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { childEnv, execute, git } from "./core.js";
import { isObject, requireThat, type Job } from "./model.js";
import { allowed } from "./workspace.js";

export interface Docker {
  type: "docker";
  image: string;
  cpus?: number;
  memoryMb?: number;
  pids?: number;
  network?: "none";
}

export function validateExecution(value: unknown) {
  if (value === undefined) return;
  requireThat(
    isObject(value) && value.type === "docker",
    "Set execution.type to docker or omit execution for host checks.",
  );
  const limits = { cpus: [0.1, 16], memoryMb: [128, 16384], pids: [16, 1024] };
  requireThat(
    Object.keys(value).every(
      (k) => ["type", "image", "network"].includes(k) || Object.hasOwn(limits, k),
    ),
    "Unknown Docker option.",
  );
  requireThat(
    typeof value.image === "string" &&
      /^[a-z0-9][a-zA-Z0-9._:/-]{0,239}(?:@sha256:[a-f0-9]{64})?$/.test(value.image),
    "Specify a local Docker image name, tag or digest.",
  );
  requireThat(
    value.network === undefined || value.network === "none",
    "Docker checks require network none.",
  );
  for (const [k, [lo, hi]] of Object.entries(limits)) {
    const n = value[k];
    if (n !== undefined)
      requireThat(
        typeof n === "number" && n >= lo && n <= hi && (k === "cpus" || Number.isInteger(n)),
        "Invalid Docker " + k + " (expected " + lo + " to " + hi + ").",
      );
  }
}

export function isolationLabel(cfg: Docker) {
  return (
    "Docker " +
    cfg.image +
    " · network off · " +
    (cfg.cpus ?? 1) +
    " CPUs · " +
    (cfg.memoryMb ?? 1024) +
    " MiB · " +
    (cfg.pids ?? 128) +
    " PIDs"
  );
}

export function inspectImage(root: string, cfg: Docker) {
  const id = execute(["docker", "image", "inspect", "--format", "{{.Id}}", cfg.image], root, {
    env: childEnv(),
    timeout: 30,
  }).stdout.trim();
  requireThat(
    /^sha256:[a-f0-9]{64}$/.test(id),
    "Cannot resolve the local Docker image. Pull it explicitly before approving checks.",
  );
  return id;
}

// Stage regular index entries in a private directory. No .git link, ignored
// build files, local config, sockets, symlinks or arbitrary host directories.
function snapshot(job: Job, dest: string) {
  const paths: string[] = [];
  const executable = new Set<string>();
  for (const line of git(job.worktree, "ls-files", "--stage", "-z").split("\0")) {
    if (!line) continue;
    const name = line.slice(line.indexOf("\t") + 1);
    requireThat(
      /^100(?:644|755) [a-f0-9]+ 0\t/.test(line),
      "Docker checks require regular files. Remove symlinks and submodules first.",
    );
    if (allowed(name)) {
      paths.push(name);
      if (line.startsWith("100755")) executable.add(name);
    }
  }
  requireThat(
    paths.length && job.touched?.every((n) => paths.includes(n)),
    "The Docker source snapshot would omit an edited file.",
  );
  requireThat(
    !/[,"\r\n]/.test(dest),
    "Use a temporary directory without commas, quotes or newlines for Docker.",
  );
  mkdirSync(dest);
  execute(
    ["git", "checkout-index", "--prefix=" + dest.replaceAll(sep, "/") + "/", "-z", "--stdin"],
    job.worktree,
    { input: paths.join("\0") + "\0" },
  );
  // Only the inner directory is visible to the container's unprivileged user.
  // Its parent stays private to the runner.
  chmodSync(dest, 0o755);
  const dirs = new Set<string>();
  const manifest = paths.map((name) => {
    let dir = dest;
    for (const part of name.split("/").slice(0, -1)) {
      dir = join(dir, part);
      if (!dirs.has(dir)) {
        chmodSync(dir, 0o755);
        dirs.add(dir);
      }
    }
    const file = join(dest, name);
    chmodSync(file, executable.has(name) ? 0o755 : 0o644);
    const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
    return hash + "  ./" + name;
  });
  return manifest.join("\n") + "\n";
}

export function dockerSession(job: Job, cfg: Docker) {
  const cwd = job.worktree,
    env = childEnv(),
    timeout = job.config.timeoutSeconds;
  const name = "fourline-" + randomUUID();
  const temp = mkdtempSync(join(tmpdir(), "fourline-checks-"));
  const dir = join(temp, "source");
  let manifest: string;
  let image: string;
  let launched = false;
  function close() {
    try {
      if (launched) execute(["docker", "rm", "--force", name], cwd, { timeout: 30, env });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  try {
    image = inspectImage(cwd, cfg);
    requireThat(!job.policy || image === job.policy.image, "Docker image changed since approval.");
    manifest = snapshot(job, dir);
    const memory = cfg.memoryMb ?? 1024;
    launched = true;
    execute(
      [
        "docker",
        "run",
        "--detach",
        "--rm",
        "--pull=never",
        "--name",
        name,
        "--network=none",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--user=65532:65532",
        "--pids-limit=" + (cfg.pids ?? 128),
        "--cpus=" + (cfg.cpus ?? 1),
        "--memory=" + memory + "m",
        "--memory-swap=" + memory + "m",
        "--tmpfs",
        "/tmp:rw,nosuid,nodev,size=128m,mode=1777",
        "--tmpfs",
        "/workspace:rw,nosuid,nodev,size=" + memory + "m,mode=1777",
        "--mount",
        "type=bind,src=" + dir + ",dst=/input,readonly",
        "--env",
        "HOME=/tmp",
        "--workdir",
        "/workspace",
        "--entrypoint",
        "sleep",
        image,
        String(120 + (timeout + 30) * job.config.checks.length),
      ],
      cwd,
      { env, timeout: 60 },
    );
    execute(["docker", "exec", name, "cp", "-R", "/input/.", "/workspace/"], cwd, {
      env,
      timeout: 60,
    });
  } catch (error) {
    // The daemon may have started a container even when the client timed out.
    try {
      close();
    } catch {
      /* retain the setup error */
    }
    throw error;
  }
  return {
    close,
    image,
    run(argv: string[]) {
      const command = argv.map((a) => (a === "{node}" ? "node" : a === "{python}" ? "python3" : a));
      const result = execute(["docker", "exec", name, ...command], cwd, {
        env,
        timeout,
        check: false,
      });
      requireThat(
        result.code >= 0 && ![125, 126, 127, 137].includes(result.code),
        "Docker could not complete a command. Exit " +
          result.code +
          ". " +
          result.stderr.slice(-500),
      );
      if (!result.code) {
        const check = execute(["docker", "exec", "-i", name, "sha256sum", "-c", "-"], cwd, {
          env,
          timeout: 30,
          input: manifest,
          check: false,
        });
        requireThat(
          check.code === 0,
          "Docker checks modified or removed tracked files, or the image lacks sha256sum.",
        );
      }
      return result;
    },
  };
}
