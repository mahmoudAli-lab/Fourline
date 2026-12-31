import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { atomic, execute, git, stat } from "./core.js";
import { reserved, isObject, requireThat, type Job } from "./model.js";
import type { Project } from "./project.js";

const denied = new Set(
  (
    ".git .github .gitlab .fourline .claude .agents .codex .ssh .vscode .idea .husky " +
    ".gitmodules .gitconfig .gitattributes .gitignore .npmrc .pypirc .netrc id_rsa id_ed25519 credentials " +
    "credentials.json .mcp.json agents.md claude.md node_modules .venv"
  ).split(" "),
);
const sensitive =
  /^(?:\.env.*|.*\.(?:pem|key|pfx|p12|jks|env|kubeconfig)|.*(?:secret|credentials).*\.json)$/i;
const limit = 256000;

// Match the entire slash-separated path. '*' includes directories. Memoize wildcard states.
function glob(name: string, pattern: string) {
  const tokens = pattern.toLowerCase().match(/\*+|\[[!]?\]?[^\]]+\]|./gu) ?? [];
  let at = new Set([0]);
  for (const token of tokens) {
    if (!at.size) return false;
    if (token.startsWith("*")) {
      const first = Math.min(...at);
      for (let i = first; i <= name.length; i++) at.add(i);
    } else {
      const negated = token.startsWith("[!");
      const set = token.slice(negated ? 2 : 1, -1).replace(/[\\\]^]/g, (c) => "\\" + c);
      const group =
        token.length > 1 && token.startsWith("[")
          ? new RegExp("^[" + (negated ? "^" : "") + set + "]$")
          : null;
      const next = new Set<number>();
      for (const i of at)
        if (i < name.length && (token === "?" || (group ? group.test(name[i]) : name[i] === token)))
          next.add(i + 1);
      at = next;
    }
  }
  return at.has(name.length);
}
export function matches(name: string, patterns: string[] = []) {
  return patterns.some((p) => glob(name.toLowerCase(), p));
}
export function allowed(name: unknown, protectedPaths: string[] = []): name is string {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 400 ||
    /[\\:*?"<>|\x00-\x1f\x7f]/.test(name)
  )
    return false;
  return (
    !name
      .toLowerCase()
      .split("/")
      .some(
        (part) =>
          !part ||
          /[ .]$/.test(part) ||
          denied.has(part) ||
          reserved.test(part.split(".")[0]) ||
          /^\.?git~\d+$/.test(part) ||
          sensitive.test(part),
      ) && !matches(name, protectedPaths)
  );
}
export function safePath(root: string, name: unknown, protectedPaths: string[] = []) {
  requireThat(allowed(name, protectedPaths), "Unsafe or protected path " + String(name) + ".");
  let path = root;
  for (const part of name.split("/")) {
    path = join(path, part);
    const info = stat(path);
    requireThat(!info?.isSymbolicLink(), "Refusing a symlink at " + name);
    if (info) {
      const rel = relative(realpathSync(root), realpathSync(path));
      requireThat(rel !== ".." && !rel.startsWith(".." + sep), "Path outside the job.");
      requireThat(
        !(info.isDirectory() && stat(join(path, ".git"))),
        "Nested repository at " + name,
      );
    }
  }
  return path;
}
export function source(root: string, name: string) {
  const path = safePath(root, name),
    info = stat(path);
  const entry = git(root, "--literal-pathspecs", "ls-files", "-s", "--", name);
  requireThat(
    /^100(?:644|755) /.test(entry) && info?.isFile(),
    "Expected a tracked regular file at " + name,
  );
  requireThat(info && info.size <= limit, name + " exceeds " + limit + " bytes.");
  const bytes = readFileSync(path);
  requireThat(!bytes.includes(0), "Binary data in " + name);
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}
export function verify(job: Job) {
  const root = job.worktree;
  requireThat(
    stat(root)?.isDirectory() &&
      realpathSync(git(root, "rev-parse", "--show-toplevel")) === realpathSync(root),
    "Missing or invalid job worktree.",
  );
  requireThat(
    git(root, "symbolic-ref", "--short", "HEAD") === job.branch &&
      git(root, "rev-parse", "HEAD") === (job.commit ?? job.base) &&
      git(root, "write-tree") === job.tree &&
      !git(root, "diff", "--no-ext-diff", "--no-textconv", "--name-only", "-z") &&
      !git(root, "ls-files", "--others", "--exclude-standard", "-z"),
    "Worktree changed outside Fourline. Inspect git status and restore unexpected changes before resuming.",
  );
  return root;
}
export function patch(job: Job, binary = false) {
  return (
    git(
      job.worktree,
      "diff",
      ...(binary ? ["--binary"] : []),
      "--cached",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--no-renames",
      job.base,
      "--",
    ) + "\n"
  );
}
export function changed(job: Job) {
  return git(job.worktree, "diff", "--cached", "--no-renames", "--name-only", "-z", job.base, "--")
    .split("\0")
    .filter(Boolean);
}
export function addTree(project: Project, job: Job) {
  const path = job.worktree;
  requireThat(
    !stat(dirname(path))?.isSymbolicLink() && !stat(path),
    "Worktree path already exists or is a link. Inspect " + path,
  );
  mkdirSync(dirname(path), { recursive: true });
  git(project.root, "worktree", "add", "-b", job.branch, path, job.base);
  return verify(job);
}
interface FileChange {
  path: string;
  original: string | null;
  value: string;
  mode: number;
}
function write(change: FileChange, text: string | null) {
  if (text === null) rmSync(change.path, { force: true });
  else {
    atomic(change.path, text, change.mode);
    chmodSync(change.path, change.mode);
  }
}
export function apply(job: Job, edits: unknown) {
  const root = verify(job);
  requireThat(
    Array.isArray(edits) && edits.length <= 60,
    "Expected an edits array with at most 60 operations.",
  );
  const updates = new Map<string, FileChange>(),
    names = new Set<string>();
  for (const edit of edits) {
    requireThat(
      isObject(edit) && Object.keys(edit).sort().join(",") === "after,before,path",
      "Each edit needs exactly path, before and after.",
    );
    const { path: name, before, after } = edit;
    requireThat(typeof name === "string", "Expected a file path.");
    const path = safePath(root, name, job.config.protected);
    if (matches(name, job.config.protectExisting))
      requireThat(
        !git(root, "--literal-pathspecs", "ls-tree", "-z", job.base, "--", name),
        "Existing file protected by project policy at " + name,
      );
    requireThat(
      typeof after === "string" && !after.includes("\0") && after.isWellFormed(),
      "after must be UTF-8 text.",
    );
    const current = updates.get(name);
    if (!current) {
      const folded = name.normalize("NFC").toLowerCase();
      requireThat(!names.has(folded), "Ambiguous path casing at " + name);
      names.add(folded);
    }
    const original = current ? current.original : existsSync(path) ? source(root, name) : null;
    const text = current ? current.value : original;
    let value: string;
    if (text === null) {
      requireThat(
        execute(["git", "check-ignore", "-q", "--", name], root, { check: false }).code === 1,
        "Cannot create ignored or invalid file " + name,
      );
      requireThat(
        before === null && after,
        "New file " + name + " needs before=null and nonempty after.",
      );
      value = after;
    } else {
      requireThat(
        typeof before === "string" && before.length,
        "Expected a nonempty literal before for " + name,
      );
      const eol = (s: string) => (text.includes("\r\n") ? s.replace(/\r?\n/g, "\r\n") : s);
      const needle = eol(before),
        i = text.indexOf(needle);
      requireThat(
        i >= 0 && i === text.lastIndexOf(needle),
        "before must match exactly once in " + name,
      );
      value = text.slice(0, i) + eol(after) + text.slice(i + needle.length);
    }
    requireThat(Buffer.byteLength(value) <= limit, "Result too large in " + name);
    updates.set(name, { path, original, value, mode: (stat(path)?.mode ?? 0o644) & 0o777 });
  }
  if (!updates.size) return;
  requireThat(
    updates.size <= 24 &&
      [...updates.values()].reduce((s, c) => s + c.value.length, 0) <= 1_000_000,
    "Limit each response to 24 files and one million characters.",
  );
  const touched: FileChange[] = [];
  try {
    for (const [name, change] of updates) {
      safePath(root, name);
      touched.push(change);
      write(change, change.value);
    }
    git(root, "--literal-pathspecs", "add", "--", ...updates.keys());
    const tree = git(root, "write-tree");
    for (const name of changed(job)) safePath(root, name, job.config.protected);
    requireThat(
      patch(job).length <= 96000,
      "The job diff exceeds 96,000 characters. Break up the task.",
    );
    verify({ ...job, tree });
    job.tree = tree;
  } catch (e) {
    try {
      for (const c of touched.reverse()) write(c, c.original);
    } finally {
      git(root, "read-tree", job.tree);
    }
    throw e;
  }
}
