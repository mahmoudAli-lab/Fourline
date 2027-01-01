import { validateVisual } from "./visual.js";
import { validateMeter } from "./usage.js";
import { inspectImage, isolationLabel, validateExecution } from "./isolation.js";
import { checkRequestedModels, validateReview } from "./review.js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { asset, atomic, expand, git, json, now, read, root, stat, which } from "./core.js";
import {
  isObject,
  member,
  providers,
  reviewers,
  reserved,
  roles,
  requireThat,
  type Config,
  type Job,
  type LogEvent,
  type Options,
  type Provider,
} from "./model.js";

export function jobId(id: string) {
  requireThat(
    typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(id) && !reserved.test(id),
    "Use 1–48 lowercase letters, digits and hyphens, beginning with a letter or digit.",
  );
  return id;
}
const argv = (value: unknown) =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((s) => typeof s === "string" && s.trim() && !s.includes("\0"));
function validateConfig(cfg: unknown): asserts cfg is Config {
  requireThat(isObject(cfg), "Expected a Fourline configuration object.");
  requireThat(
    !["delivery", "autoPr", "autoPR", "autoMerge"].some((key) => Object.hasOwn(cfg, key)),
    "Set --auto-pr or --auto-merge on factory, new or sync. Project files cannot enable publishing.",
  );
  // A v1 runner silently ignores unknown fields. Prevent a downgrade from
  // turning isolated checks into host commands or dropping a spending limit.
  const enhanced =
    cfg.execution !== undefined || cfg.usage !== undefined || cfg.visual !== undefined;
  requireThat(
    cfg.version === (enhanced ? 2 : 1),
    enhanced
      ? "Set version to 2 for execution, usage or visual settings. Older runners cannot enforce them."
      : "Use version 1 for legacy configuration, or version 2 with execution, usage or visual settings.",
  );
  if (enhanced) {
    const known = new Set([
      "version",
      "provider",
      "roleProviders",
      "independentReview",
      "reviewModel",
      "command",
      "checks",
      "protected",
      "protectExisting",
      "securityGlobs",
      "timeoutSeconds",
      "maxRepairs",
      "shareFailureOutput",
      "context",
      "usage",
      "visual",
      "execution",
    ]);
    for (const key of Object.keys(cfg))
      requireThat(known.has(key), "Unknown version 2 configuration field " + key + ".");
  }
  requireThat(member(providers, cfg.provider), "Invalid provider.");
  requireThat(
    isObject(cfg.roleProviders) &&
      Object.entries(cfg.roleProviders).every(
        ([role, p]) => member(roles, role) && member(providers, p),
      ),
    "Invalid roleProviders. See docs/providers.md.",
  );
  if ([cfg.provider, ...Object.values(cfg.roleProviders)].includes("command"))
    requireThat(argv(cfg.command), "The command provider needs a nonempty command array.");
  for (const [key, min, max] of [
    ["maxRepairs", 0, 5],
    ["timeoutSeconds", 1, 7200],
  ] as const) {
    const n = cfg[key];
    requireThat(
      typeof n === "number" && Number.isInteger(n) && n >= min && n <= max,
      key + " must be an integer from " + min + " to " + max + ".",
    );
  }
  requireThat(
    Array.isArray(cfg.checks) && cfg.checks.length && cfg.checks.every(argv),
    'Configure at least one real check in .fourline/config.json, e.g. [["node", "--test"]].',
  );
  for (const key of ["protected", "protectExisting", "securityGlobs"]) {
    const val = cfg[key];
    requireThat(
      val === undefined || (Array.isArray(val) && val.every((p) => typeof p === "string" && p)),
      key + " must be a list of path globs.",
    );
  }
  requireThat(
    cfg.shareFailureOutput === undefined || typeof cfg.shareFailureOutput === "boolean",
    "shareFailureOutput must be true or false.",
  );
  requireThat(
    typeof cfg.context === "string" && cfg.context.length <= 16000,
    "Provide .fourline/context.md with at most 16,000 characters.",
  );
}

export function validate(cfg: unknown, history: LogEvent[] = []): asserts cfg is Config {
  validateConfig(cfg);
  validateExecution(cfg.execution);
  validateMeter(cfg.usage);
  validateVisual(cfg);
  validateReview(cfg, history);
}

const checks: Record<string, string[][]> = {
  node: [
    ["npm", "ci"],
    ["npm", "test"],
  ],
  dotnet: [["dotnet", "test"]],
  go: [["go", "test", "./..."]],
  rust: [["cargo", "test"]],
  python: [["{python}", "-m", "unittest", "discover", "-v"]],
  pytest: [["{python}", "-m", "pytest", "-q"]],
  custom: [],
};
export const profiles = ["auto", ...Object.keys(checks)];
function detect(path: string) {
  const files = readdirSync(path);
  const hits = [];
  if (files.some((f) => /\.(slnx?|csproj)$/.test(f))) hits.push("dotnet");
  if (files.includes("package.json")) hits.push("node");
  if (files.includes("go.mod")) hits.push("go");
  if (files.includes("Cargo.toml")) hits.push("rust");
  if (files.includes("pytest.ini") || files.includes("conftest.py")) hits.push("pytest");
  else if (files.includes("pyproject.toml") || files.some((f) => f.endsWith(".py")))
    hits.push("python");
  return hits.length === 1 ? hits[0] : "custom";
}
export function defaults(profile: string, provider: Provider = "manual") {
  requireThat(
    Object.hasOwn(checks, profile) && member(providers, provider),
    "Unknown profile or provider.",
  );
  return {
    version: 1,
    provider,
    roleProviders: {},
    command: [],
    timeoutSeconds: 600,
    maxRepairs: 1,
    shareFailureOutput: false,
    protected: ["infra/*", "deploy/*", "migrations/*", "*/migrations/*"],
    protectExisting: [],
    securityGlobs: [
      "*auth*",
      "*permission*",
      "*payment*",
      "*token*",
      "*login*",
      "*security*",
      "*package.json",
      "*.csproj",
    ],
    checks: checks[profile],
  };
}

export class Project {
  readonly root: string;
  readonly data: string;
  readonly trees: string;
  readonly folder: string;
  constructor(path: string) {
    try {
      this.root = realpathSync(git(path, "rev-parse", "--show-toplevel"));
    } catch {
      throw new Error("Run inside a Git repository. Check that git is on PATH.");
    }
    const common = realpathSync(
      git(this.root, "rev-parse", "--path-format=absolute", "--git-common-dir"),
    );
    this.data = join(common, "fourline");
    this.folder = join(this.root, ".fourline");
    this.trees = join(
      dirname(this.root),
      ".fourline-" + createHash("sha256").update(common).digest("hex").slice(0, 10),
    );
  }
  init(profile = "auto", provider: Provider = "manual", skills = false) {
    const items = new Map([
      [
        join(this.folder, "config.json"),
        json(defaults(profile === "auto" ? detect(this.root) : profile, provider)),
      ],
      [join(this.folder, "context.md"), asset("context.md")],
    ]);
    if (skills) {
      const guides = readdirSync(join(root, "skills")).filter((s) =>
        /^fourline(?:-[a-z0-9]+)*$/.test(s),
      );
      requireThat(guides.includes("fourline"), "Missing Fourline skills in this distribution.");
      for (const guide of guides)
        for (const host of [".claude", ".agents"]) {
          items.set(
            join(this.root, host, "skills", guide, "SKILL.md"),
            read(join(root, "skills", guide, "SKILL.md")),
          );
        }
    }
    for (const file of items.keys()) {
      for (let p = file; p !== this.root; p = dirname(p))
        requireThat(!stat(p)?.isSymbolicLink(), "Refusing a symlinked configuration path at " + p);
    }
    for (const [file, body] of items) {
      const keep = existsSync(file);
      if (!keep) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body, { flag: "wx" });
      }
      console.log(keep ? "Kept" : "Created", relative(this.root, file));
    }
    console.log("Review the project context and checks before creating jobs.");
    if (!JSON.parse(read(join(this.folder, "config.json")))?.checks?.length)
      console.log("No checks selected. Add your build and test commands to .fourline/config.json.");
  }
  snapshot({ provider, reviewer, independentReview, reviewModel }: Options = {}): Config {
    const file = join(this.folder, "config.json"),
      context = join(this.folder, "context.md");
    requireThat(existsSync(file), "Run fourline init first.");
    requireThat(
      stat(this.folder)?.isDirectory() && stat(file)?.isFile() && stat(context)?.isFile(),
      "Use regular files for project configuration and context.",
    );
    const cfg: unknown = JSON.parse(read(file));
    requireThat(isObject(cfg), "Expected a configuration object.");
    if (provider) cfg.provider = provider;
    if (independentReview || reviewModel !== undefined) cfg.independentReview = true;
    if (reviewModel !== undefined) cfg.reviewModel = reviewModel;
    if (cfg.roleProviders === undefined) cfg.roleProviders = {};
    if (reviewer && isObject(cfg.roleProviders))
      for (const r of reviewers) cfg.roleProviders[r] = reviewer;
    cfg.context = read(context);
    validate(cfg);
    return cfg;
  }
  doctor() {
    const cfg = this.snapshot();
    checkRequestedModels(cfg);
    if (cfg.independentReview)
      console.log("Independent review required", cfg.reviewModel ?? "across model families");
    console.log(
      "Project",
      this.root,
      "\nRevision",
      git(this.root, "rev-parse", "--short", "HEAD"),
      "\nProvider",
      cfg.provider,
      cfg.roleProviders,
    );
    console.log(
      "Checks",
      cfg.execution ? "in Docker" : "on the host",
      cfg.checks.map((argv) => JSON.stringify(argv)).join(" "),
    );
    if (cfg.usage)
      console.log(
        "Job limits",
        cfg.usage.maxTokens ?? "unlimited",
        "tokens · USD",
        cfg.usage.maxUsd ?? "unlimited",
      );
    const commands = new Set(cfg.execution ? [] : cfg.checks.map((c) => expand(c)[0]));
    if (cfg.execution)
      console.log(isolationLabel(cfg.execution), inspectImage(this.root, cfg.execution));
    let missing = false;
    for (const p of new Set([cfg.provider, ...Object.values(cfg.roleProviders)])) {
      if (p === "manual") continue;
      if (p === "openai" || p === "anthropic") {
        for (const suffix of ["_API_KEY", "_MODEL"]) {
          const key = p.toUpperCase() + suffix;
          console.log(key, process.env[key] ? "set" : "missing");
          missing ||= !process.env[key];
        }
      } else commands.add(p === "command" ? expand(cfg.command!)[0] : p);
    }
    for (const cmd of commands) {
      const found = which(cmd, this.root);
      console.log(cmd, "->", found ?? "missing");
      missing ||= !found;
    }
    requireThat(
      !missing,
      "Supply missing commands or environment variables, or adjust the configuration.",
    );
    console.log("Commands found. Credentials and results are checked only during a run.");
  }
  files(id: string) {
    return join(this.data, "jobs", jobId(id));
  }
  lock(id: string) {
    return join(this.data, "locks", jobId(id) + ".lock");
  }
  read(id: string): Job {
    const path = join(this.files(id), "job.json");
    requireThat(stat(path)?.isFile(), "Unknown job " + id + ". Run fourline status.");
    const job: Job = JSON.parse(read(path));
    requireThat(
      (job.version === 1 || job.version === 2) && job.id === id && job.branch === "fourline/" + id,
      "Invalid saved job.",
    );
    // Jobs saved before the mode field already require all four approvals.
    if (job.mode === undefined) job.mode = "supervised";
    requireThat(
      (job.mode === "supervised" && !job.policy) ||
        (job.mode === "autonomous" &&
          job.policy &&
          job.version === 2 &&
          (!job.delivery || (job.issue && job.delivery.mode === "draft"))),
      "Unsupported saved job mode or missing autonomous policy.",
    );
    validate(job.config, job.history);
    if (job.delivery !== undefined) {
      requireThat(
        job.delivery &&
          job.origin &&
          job.baseBranch &&
          (job.delivery.mode === "merge" || job.delivery.mode === "draft") &&
          ["pending", "draft", "checking", "needs-human", "merged"].includes(job.delivery.status),
        "Invalid saved delivery policy. Inspect the job before continuing.",
      );
    }
    requireThat(
      job.version === 2 || (job.config.version === 1 && !job.ci),
      "This job requires version 2.",
    );
    return job;
  }
  list() {
    const dir = join(this.data, "jobs");
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .sort()
      .filter((id) => stat(join(dir, id, "job.json"))?.isFile())
      .map((id) => this.read(id));
  }
  save(job: Job) {
    validate(job.config, job.history);
    job.updated = now();
    atomic(join(this.files(job.id), "job.json"), json(job));
  }
}
