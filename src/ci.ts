import { git, read, stat } from "./core.js";
import { create } from "./engine.js";
import { gh, origin } from "./issues.js";
import { isObject, requireThat, type Options } from "./model.js";
import { jobId, type Project } from "./project.js";

export interface Failure {
  commit: string;
  branch: string;
  parent?: string;
  run?: number;
  attempt?: number;
  failedSteps?: number;
  categories: string[];
}

// Only fixed descriptions, diagnostic codes and operator-selected file names
// cross the log boundary. Even a line that looks like a test name is untrusted.
const rules: [string, RegExp, string][] = [
  [
    "test",
    /\b(?:assertionerror|assertion failed|err_assertion|tests? failed|fail(?:ed)?\s+\S+\.(?:test|spec)\.|xunit|pytest failed)\b|\bfailed[: ]+[1-9]\d*\b|\bnot ok \d+|\bfail \S+test|(?:#|ℹ) fail [1-9]/i,
    "Reproduce the failing assertion, compare expected and actual behavior and add a focused regression test.",
  ],
  [
    "build",
    /\berror (?:TS|CS|FS|MSB|NU|NG)\d{3,6}\b|\b(?:compilation failed|typeerror|syntaxerror|cannot find module|undefined reference|build failed)\b/i,
    "Check the compiler diagnostic against the source, dependencies and API contract.",
  ],
  [
    "lint",
    /\b(?:eslint|stylelint|prettier|lint failed|formatting issues|ruff check)\b/i,
    "Fix the specific rule violation without disabling a rule.",
  ],
  [
    "dependency",
    /\b(?:ERESOLVE|ETARGET|ELOCKVERIFY|NU1\d{3}|npm (?:ERR!|error) code|lockfile is out of date|unable to resolve dependency)\b/i,
    "Compare manifests with the lockfile and reproduce installation in a clean environment.",
  ],
  [
    "environment",
    /\b(?:timed? out|timeout|enospc|econnreset|out of memory|permission denied|no space left|runner lost|rate limit exceeded|etimedout|enotfound)\b/i,
    "Check runner capacity, permissions and connectivity. Ask for operator intervention if there is no code defect.",
  ],
];
const limit = 4 * 1024 * 1024;
export function analyze(log: string, include: string[], remote = false) {
  requireThat(
    log.trim() && !log.includes("\0") && Buffer.byteLength(log) <= limit,
    "Provide a nonempty text log up to 4 MiB.",
  );
  const text = log.replace(/\x1b\[[0-9;]*m/g, "");
  const matches = rules.filter(([, pattern]) => pattern.test(text));
  requireThat(
    remote || matches.length || /\b(failed|failure|exit code [1-9]\d*|error)\b/i.test(text),
    "No failure detected in this log.",
  );
  const codes = [...new Set(text.match(/\b(?:TS|CS|FS|MSB|NU|NG)\d{3,6}\b/g))].slice(0, 8);
  const files = include
    .filter((name) => text.includes(name))
    .slice(0, 12)
    .map((name) => {
      const location = text
        .slice(text.indexOf(name) + name.length)
        .match(/^(?:\(|:)([1-9]\d{0,6})(?:[:,](\d{1,5}))?/);
      return location ? name + ":" + location[1] + (location[2] ? ":" + location[2] : "") : name;
    });
  return {
    categories: matches.length ? matches.map(([tag]) => tag) : ["unclassified"],
    guidance: [
      ...matches.map(([tag, , advice]) => "- " + tag + " — " + advice),
      ...(!matches.length
        ? ["- Unknown failure. Ask the operator for a minimal reproduction before proposing edits."]
        : []),
      ...(codes.length ? ["Diagnostic codes found in the log — " + codes.join(", ")] : []),
      ...(files.length ? ["Selected files mentioned in the log — " + files.join(", ")] : []),
    ].join("\n"),
  };
}

function failedRun(root: string, repo: string, number: string, commit: string) {
  requireThat(
    /^[1-9]\d*$/.test(number) && Number.isSafeInteger(Number(number)),
    "Supply a positive GitHub Actions run ID.",
  );
  let data: unknown;
  try {
    data = JSON.parse(
      gh(
        root,
        repo,
        "run",
        "view",
        number,
        "--json",
        "databaseId,headSha,status,conclusion,attempt,jobs",
      ),
    );
  } catch {
    throw new Error("Cannot verify the Actions run. Check the run ID, gh version and read access.");
  }
  requireThat(
    isObject(data) &&
      data.databaseId === Number(number) &&
      data.status === "completed" &&
      data.conclusion === "failure" &&
      typeof data.attempt === "number" &&
      Number.isSafeInteger(data.attempt) &&
      data.attempt > 0 &&
      Array.isArray(data.jobs),
    "Expected a completed, failed GitHub Actions run with a valid attempt.",
  );
  requireThat(
    data.headSha === commit,
    "The failed workflow used a different commit. Check out its head or specify the matching --from job.",
  );
  const failedSteps = data.jobs
    .filter(isObject)
    .flatMap((j) => (Array.isArray(j.steps) ? j.steps : []))
    .filter((s) => isObject(s) && s.conclusion === "failure").length;
  let log: string;
  try {
    log = gh(root, repo, "run", "view", number, "--attempt", String(data.attempt), "--log-failed");
  } catch {
    throw new Error(
      "Failed step logs unavailable. Check Actions read access or use --log with a local excerpt.",
    );
  }
  return { run: Number(number), attempt: data.attempt, failedSteps, log };
}

export async function ciJob(
  project: Project,
  id: string,
  opts: Options & { run?: string; log?: string; from?: string },
) {
  jobId(id);
  requireThat(
    (opts.run !== undefined) !== (opts.log !== undefined),
    "Choose exactly one of --run or --log.",
  );
  const parent = opts.from !== undefined ? project.read(opts.from) : undefined;
  if (parent) {
    requireThat(
      parent.commit &&
        ["committed", "published"].includes(parent.stage) &&
        git(project.root, "rev-parse", "--verify", "refs/heads/" + parent.branch) === parent.commit,
      "Use --from with an unchanged committed job branch.",
    );
    requireThat(
      !opts.provider && !opts.reviewer && !opts.independentReview && opts.reviewModel === undefined,
      "A repair using --from inherits the original provider and review policy.",
    );
  }
  const commit = parent?.commit ?? git(project.root, "rev-parse", "--verify", "HEAD");
  const branch = parent?.branch ?? git(project.root, "branch", "--show-current");
  const include = [...new Set([...(parent?.include ?? []), ...(opts.include ?? [])])];
  let log: string, remote: ReturnType<typeof failedRun> | undefined;
  let repo = parent?.origin;
  if (opts.run !== undefined) {
    const current = origin(project.root);
    requireThat(!repo || current === repo, "The source job and repository differ.");
    repo = current;
    remote = failedRun(project.root, current, opts.run, commit);
    log = remote.log;
  } else {
    const info = stat(opts.log!);
    requireThat(info?.isFile() && info.size <= limit, "Expected a regular log file up to 4 MiB.");
    log = read(opts.log!);
  }
  const { categories, guidance } = analyze(log, include, !!remote);
  const ci: Failure = {
    commit,
    branch,
    parent: parent?.id,
    run: remote?.run,
    attempt: remote?.attempt,
    failedSteps: remote?.failedSteps,
    categories,
  };
  const description = [
    "Repair CI failure" +
      (ci.run
        ? " in Actions run " + ci.run + " (attempt " + ci.attempt + ")"
        : " from a local log"),
    "Revision " +
      commit +
      (ci.failedSteps !== undefined
        ? " · " + ci.failedSteps + " failed steps"
        : " · operator-selected revision"),
    "These signals are hypotheses. Confirm the cause against the selected source.",
    guidance,
    "Preserve the intended behavior. Never weaken checks, bypass review or change CI policy. Ask for missing context. Run the configured regression checks only after approval.",
  ].join("\n");
  return create(project, id, description, { ...opts, origin: repo, include, ci }, parent?.config);
}
