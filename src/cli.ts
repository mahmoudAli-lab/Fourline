#!/usr/bin/env node
import { authorize } from "./autonomy.js";
import { plan } from "./planning.js";
import { live } from "./live.js";
import { visualNotice } from "./visual.js";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { clean, json, message, read, root } from "./core.js";
import { board, brief, hint } from "./dashboard.js";
import { ciJob } from "./ci.js";
import { demo } from "./demo.js";
import { deliver } from "./delivery.js";
import { create, operate, switchProvider } from "./engine.js";
import { factory, factoryStatus } from "./factory.js";
import { issueWarning } from "./issues.js";
import { publish, refresh, sync } from "./github.js";
import { member, providers, requireThat, roles, type Job } from "./model.js";
import { paused, budgetStatus, raiseBudget, usageReport, usageText } from "./usage.js";
import { isolationLabel } from "./isolation.js";
import { jobId, profiles, Project } from "./project.js";

const commands: Record<string, [string, number, number, string]> = {
  demo: ["[--dir PATH]  Run an offline exercise with a real failing test", 0, 0, "dir"],
  init: [
    "[--profile NAME] [--provider NAME] [--skills]  Set up your project",
    0,
    0,
    "profile provider skills",
  ],
  doctor: ["  Check configuration and executables", 0, 0, ""],
  refresh: [
    "ID [--supervised]  Restart a changed issue or take over a paused autonomous issue",
    1,
    1,
    "supervised",
  ],
  authorize: [
    '(--issue N | "task" --id ID) --allow FILE ... [--auto-pr] [--confirm FINGERPRINT] | --revoke ID',
    0,
    1,
    "issue id allow auto-pr confirm revoke",
  ],
  factory: [
    "(TASK | --file PATH | --issue NUMBER | --resume ID) [--id ID] [--mode supervised|plan-only|autonomous] [--json] [--include PATH ...] [--provider NAME] [--reviewer NAME] [--independent-review] [--review-model ID] [--auto-pr | --auto-merge]",
    0,
    1,
    "file issue resume id mode json include provider reviewer independent-review review-model auto-pr auto-merge",
  ],
  new: [
    "ID (TASK | --file PATH) [--include PATH ...] [--provider NAME] [--reviewer NAME] [--independent-review] [--review-model ID] [--auto-pr | --auto-merge]",
    1,
    2,
    "file include provider reviewer independent-review review-model auto-pr auto-merge",
  ],
  sync: [
    "[--issue NUMBER | --label NAME] [--limit N] [--include PATH ...] [--provider NAME] [--reviewer NAME] [--independent-review] [--review-model ID] [--auto-pr | --auto-merge]",
    0,
    0,
    "issue label limit include provider reviewer independent-review review-model auto-pr auto-merge",
  ],
  ci: [
    "ID (--run NUMBER | --log FILE) [--from JOB] [--include PATH ...] [--provider NAME] [--reviewer NAME] [--independent-review] [--review-model ID]",
    1,
    1,
    "run log from include provider reviewer independent-review review-model",
  ],
  run: ["(ID ... | --all) [--jobs 1..8]  Resume until a human decision", 0, Infinity, "all jobs"],
  respond: ["ID FILE  Supply the pending manual reply", 2, 2, ""],
  use: ["ID PROVIDER [--role ROLE]  Route pending work", 2, 2, "role"],
  approve: ["ID (story | plan | checks | commit)  Approve and resume", 2, 2, ""],
  feedback: ["ID NOTE  Clarify or request a revision", 2, 2, ""],
  recheck: ["ID  Request another check after fixing the environment", 1, 1, ""],
  show: ["ID  Show the decision and artifact paths", 1, 1, ""],
  usage: ["[ID] [--json]  Show provider calls, tokens and cost by role", 0, 1, "json"],
  budget: ["ID [--tokens N] [--usd N]  Set or raise limits without resuming", 1, 1, "tokens usd"],
  status: ["[--json]  List local jobs", 0, 0, "json"],
  board: [
    "[--live | --output FILE.html] [--open] [--sample | --details]  View jobs offline or start local controls",
    0,
    0,
    "output open sample details live",
  ],
  pr: ["ID  Push a reviewed commit and open a GitHub draft PR", 1, 1, ""],
};
function help(name?: string) {
  console.log("Fourline • from a task to a tested Git branch\nUsage: fourline [-C PATH] COMMAND\n");
  for (const [cmd, [usage]] of Object.entries(commands))
    if (!name || name === cmd) console.log("  " + cmd.padEnd(10) + usage);
  if (name === "authorize")
    console.log(
      "\nPreview a low-risk request and its exact file list. Review the printed settings before" +
        "\nrepeating the command with --confirm and the displayed fingerprint." +
        "\nUse direct API providers with a spending limit and isolated Docker checks." +
        "\nAuthorization does not start the job. Omit --auto-pr to stay local." +
        "\n\n  fourline authorize --issue 42 --allow src/counter.js --auto-pr" +
        "\n  fourline factory --issue 42 --mode autonomous --auto-pr" +
        "\n  fourline authorize --revoke gh-42",
    );
  if (name === "refresh")
    console.log(
      "\nUse --supervised for an unchanged, open autonomous issue before commit." +
        "\nA new worktree starts at HEAD with fresh approvals and no automatic delivery." +
        "\nPrevious work is preserved. Review the new job before resuming it." +
        "\n\n  fourline refresh gh-12 --supervised",
    );
  if (name === "factory")
    console.log(
      "\nStart or resume one job. Supervised mode stops for story, plan, checks and commit approval." +
        "\n--mode plan-only previews a change offline or via an explicitly selected direct API." +
        "\n--mode autonomous requires a matching fourline authorize grant. Local or draft only." +
        "\nUse --id to name a local task or file. Otherwise the task text determines its ID." +
        "\nChoose delivery at creation. Commit approval stays local by default." +
        "\n--auto-pr publishes a draft. --auto-merge also attempts a guarded squash merge." +
        "\n--resume ID uses the saved settings, including any pending delivery." +
        '\n\n  fourline factory "Keep filters after search" --id filters' +
        "\n  fourline factory --issue 42 --mode supervised --auto-pr" +
        "\n  fourline factory --resume filters --json",
    );
  console.log(
    "\nProviders: " +
      providers.join(", ") +
      "\nProfiles: " +
      profiles.join(", ") +
      "\nRoles: " +
      roles.join(", "),
  );
}
function describe(project: Project, j: Job, result?: ReturnType<typeof factoryStatus>) {
  const folder = project.files(j.id),
    out = (s: string) => console.log(clean(s));
  out("\n" + j.id + "  [" + j.stage + "]  round " + j.round + "  " + j.branch);
  if (result)
    out(
      "Mode       " +
        result.mode +
        " · " +
        result.stopReason +
        " · revision " +
        result.revision.slice(0, 12),
    );
  else out("Mode       " + j.mode);
  out("Worktree   " + j.worktree + "\nArtifacts  " + folder);
  if (j.pr && !j.delivery) out("PR         " + j.pr);
  if (j.delivery) {
    out(
      "GitHub     " +
        j.origin +
        " → " +
        j.baseBranch +
        " · " +
        (j.delivery.mode === "merge" ? "automatic squash merge" : "automatic draft PR") +
        " · " +
        j.delivery.status,
    );
    if (j.delivery.reason) out(j.delivery.reason);
    if (j.pr) out("PR         " + j.pr);
  }
  if (j.config.independentReview)
    out(
      "Independent review required" +
        (j.config.reviewModel ? " · " + j.config.reviewModel : " · separate model families"),
    );
  if (j.config.usage) {
    const { reason } = budgetStatus(j);
    out("Usage      fourline usage " + j.id + (reason ? " · " + reason : ""));
  }
  if (j.ci) out(j.request + "\nTarget branch   " + (j.baseBranch || "detached HEAD"));
  if (j.revises) out("Revises    " + j.revises + " (previous work preserved)");
  const warning = issueWarning(project, j);
  if (warning) {
    out(warning);
    out("Next       " + hint(j));
    return;
  }
  if (j.mode === "autonomous" && j.issue && !j.commit)
    out("Restart with human approvals    fourline refresh " + j.id + " --supervised");
  if (j.waiting)
    out(
      "Send " +
        join(folder, "prompt.md") +
        " to your assistant. Save only its answer as reply.txt.",
    );
  if (j.lastLog) out("Check log  " + j.lastLog);
  if (j.findings.length) out(j.findings.join("\n"));
  if (["approve-story", "approve-plan", "needs-info", "declined"].includes(j.stage)) {
    const intake = j.outputs.intake!;
    out(intake.area + " • " + intake.risk + " risk\n" + intake.summary);
    if (j.stage === "approve-story" || j.stage === "approve-plan")
      out((j.stage === "approve-story" ? j.outputs.story : j.outputs.plan)!.summary);
  }
  if (j.stage === "approve-checks") {
    if (j.config.visual) out(visualNotice(j));
    out("Inspect " + join(folder, "changes.patch") + " before running these commands:");
    for (const args of j.config.checks) out("  " + JSON.stringify(args));
    out(
      j.config.execution
        ? isolationLabel(j.config.execution)
        : "Approval executes project code locally. Only approve trusted changes.",
    );
  }
  if (["approve-commit", "committed", "published"].includes(j.stage))
    out(
      "Review     " +
        join(folder, "pull-request.md") +
        "\nDiff       " +
        join(folder, "changes.patch"),
    );
  if (j.stage === "approve-commit") {
    if (!j.delivery) out("Approving creates a local Git commit. Publishing is a separate action.");
    else
      out(
        "Inspect pull-request.md first. Approving will commit, push and open a draft PR" +
          (j.delivery.mode === "merge" ? ", then attempt a squash merge after checks." : "."),
      );
  }
  if (j.stage === "committed")
    out("Commit     " + j.commit!.slice(0, 12) + (j.delivery ? "" : " (local only)"));
  out("Next       " + (result?.next ?? hint(j)));
}
const failed = (job: Job) =>
  (job.mode === "autonomous" && job.stage === "needs-info") ||
  !!job.issueState ||
  !!paused(job) ||
  job.delivery?.status === "needs-human" ||
  ["blocked", "declined"].includes(job.stage);
async function runMany(project: Project, names: string[], all: boolean, jobs: number) {
  requireThat(
    all !== Boolean(names.length) && Number.isInteger(jobs) && jobs >= 1 && jobs <= 8,
    "Use run ID [ID ...] or run --all, with --jobs between 1 and 8.",
  );
  const queue = all
    ? project
        .list()
        .filter((j) => j.mode === "supervised" && (member(roles, j.stage) || j.stage === "checks"))
        .map((j) => j.id)
    : [...new Set(names.map(jobId))];
  if (!queue.length) console.log("No runnable jobs. See fourline status.");
  let status = 0;
  // Each worker is a separate process, including any blocking Git and project commands.
  async function worker() {
    while (queue.length) {
      const id = queue.shift()!;
      try {
        if (jobs === 1) {
          const current = await operate(project, id);
          const job = all ? current : await deliver(project, current);
          describe(project, job);
          if (failed(job)) status = 1;
        } else {
          const ok = await new Promise<boolean>((resolve, reject) => {
            const child = spawn(
              process.execPath,
              [fileURLToPath(import.meta.url), "-C", project.root, "run", id],
              { stdio: "inherit" },
            );
            child.on("error", reject);
            child.on("close", (code) => resolve(code === 0));
          });
          if (!ok) status = 1;
        }
      } catch (e) {
        console.error(id + ": " + message(e));
        status = 1;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, worker));
  return status;
}
async function main() {
  const str = { type: "string" } as const,
    flag = { type: "boolean" } as const;
  const {
    values: v,
    positionals: [cmd, ...args],
    tokens,
  } = parseArgs({
    options: {
      project: { ...str, short: "C" },
      help: { ...flag, short: "h" },
      version: { ...flag, short: "V" },
      dir: str,
      profile: str,
      provider: str,
      skills: flag,
      reviewer: str,
      "independent-review": flag,
      "review-model": str,
      "auto-pr": flag,
      "auto-merge": flag,
      include: { ...str, multiple: true },
      file: str,
      issue: str,
      id: str,
      mode: str,
      supervised: flag,
      live: flag,
      confirm: str,
      revoke: str,
      allow: { ...str, multiple: true },
      resume: str,
      label: str,
      run: str,
      log: str,
      from: str,
      limit: str,
      tokens: str,
      usd: str,
      all: flag,
      jobs: str,
      role: str,
      json: flag,
      output: str,
      open: flag,
      sample: flag,
      details: flag,
    },
    allowPositionals: true,
    strict: true,
    tokens: true,
  });
  if (v.version) {
    console.log(JSON.parse(read(join(root, "package.json"))).version);
    return 0;
  }
  if (!cmd || v.help) {
    help(cmd);
    return 0;
  }
  requireThat(Object.hasOwn(commands, cmd), "Unknown command " + cmd + ". Run fourline --help.");
  const [usage, min, max, keys] = commands[cmd];
  requireThat(
    args.length >= min &&
      args.length <= max &&
      Object.keys(v).every((k) => k === "project" || keys.split(" ").includes(k)),
    "Usage: fourline " + cmd + " " + usage,
  );
  requireThat(v.provider === undefined || member(providers, v.provider), "Invalid provider.");
  requireThat(v.reviewer === undefined || member(providers, v.reviewer), "Invalid reviewer.");
  requireThat(v.role === undefined || member(roles, v.role), "Invalid role.");
  requireThat(!v["auto-pr"] || !v["auto-merge"], "Choose --auto-pr or --auto-merge.");
  if (cmd === "factory" || cmd === "authorize" || cmd === "board" || cmd === "refresh") {
    const seen = new Set<string>();
    for (const token of tokens) {
      if (token.kind !== "option" || token.name === "include" || token.name === "allow") continue;
      requireThat(!seen.has(token.name), "Specify --" + token.name + " only once.");
      seen.add(token.name);
    }
  }
  if (cmd === "demo") {
    const { project, job } = await demo(v.dir);
    describe(project, job);
    console.log("Demo repo ", project.root, "\nDashboard ", board(project));
    return 0;
  }
  if (cmd === "board") {
    if (v.live) {
      requireThat(
        !v.sample && !v.details && v.output === undefined,
        "--live only supports --open and --project.",
      );
      await live(new Project(v.project ?? process.cwd()), !!v.open);
      return 0;
    }
    requireThat(!v.sample || !v.details, "Choose either --sample or --details.");
    console.log(
      board(
        v.sample ? undefined : new Project(v.project ?? process.cwd()),
        v.output,
        v.details,
        v.open,
      ),
    );
    return 0;
  }
  const p = new Project(v.project ?? process.cwd()),
    [id, value] = args;
  const options = {
    delivery: v["auto-merge"] ? ("merge" as const) : v["auto-pr"] ? ("draft" as const) : undefined,
    provider: v.provider,
    reviewer: v.reviewer,
    include: v.include,
    independentReview: v["independent-review"],
    reviewModel: v["review-model"],
  };
  let job: Job;
  switch (cmd) {
    case "init":
      p.init(v.profile, v.provider, v.skills);
      return 0;
    case "doctor":
      p.doctor();
      return 0;
    case "authorize":
      await authorize(p, {
        task: args[0],
        issue: v.issue,
        id: v.id,
        allow: v.allow,
        draft: v["auto-pr"],
        confirm: v.confirm,
        revoke: v.revoke,
      });
      return 0;
    case "factory": {
      if (v.mode === "plan-only") {
        requireThat(
          v.resume === undefined &&
            !options.delivery &&
            v.reviewer === undefined &&
            v["review-model"] === undefined &&
            !v["independent-review"],
          "Plan-only mode does not support resume, reviewer or delivery flags.",
        );
        return plan(
          p,
          {
            task: args[0],
            file: v.file,
            issue: v.issue,
            id: v.id,
            include: v.include,
            provider: v.provider,
          },
          !!v.json,
        );
      }
      const { job, error } = await factory(p, {
        task: args[0],
        file: v.file,
        issue: v.issue,
        id: v.id,
        resume: v.resume,
        mode: v.mode,
        settings: options,
      });
      const result = factoryStatus(job, error);
      if (v.json) process.stdout.write(json(result));
      else describe(p, job, result);
      if (error) console.error("Fourline: " + error);
      return Number(!!error || failed(job));
    }
    case "new":
      requireThat(
        (v.file === undefined) !== (value === undefined),
        "Supply either a task or --file PATH.",
      );
      describe(p, await create(p, id, v.file === undefined ? value : read(v.file), options));
      return 0;
    case "refresh":
      describe(p, await refresh(p, id, v.supervised));
      return 0;
    case "sync": {
      requireThat(!v.issue || !v.label, "Choose either --issue or --label.");
      const jobs = await sync(p, {
        ...options,
        issue: v.issue === undefined ? undefined : Number(v.issue),
        label: v.label,
        limit: Number(v.limit ?? 10),
      });
      if (!jobs.length) console.log("No matching issues.");
      for (const j of jobs) describe(p, j);
      return Number(jobs.some((j) => j.issueState));
    }
    case "ci":
      describe(p, await ciJob(p, id, { ...options, run: v.run, log: v.log, from: v.from }));
      return 0;
    case "run":
      return runMany(p, args, !!v.all, Number(v.jobs ?? 1));
    case "use":
      requireThat(member(providers, value), "Invalid provider.");
      describe(p, await switchProvider(p, id, value, v.role));
      return 0;
    case "budget":
      await raiseBudget(
        p,
        id,
        v.tokens === undefined ? undefined : Number(v.tokens),
        v.usd === undefined ? undefined : Number(v.usd),
      );
    // fall through to display the new limits
    case "usage": {
      const report = usageReport(id ? [p.read(id)] : p.list());
      if (v.json) process.stdout.write(json(report));
      else console.log(usageText(report));
      return 0;
    }
    case "status": {
      const jobs = p.list();
      if (v.json) process.stdout.write(json(jobs.map((j) => brief(j))));
      else if (!jobs.length) {
        console.log("No jobs yet. Try this example or import GitHub issues with fourline sync.");
        console.log('fourline new readme "Add setup steps to README.md"');
      } else
        for (const j of jobs)
          console.log(
            j.id.padEnd(20),
            (paused(j)
              ? "budget-paused"
              : j.issueState
                ? "issue-" + j.issueState
                : j.waiting
                  ? "reply-" + j.waiting
                  : j.stage === "published" && j.delivery
                    ? j.delivery.status
                    : j.stage
            ).padEnd(20),
            clean(j.request.split("\n")[0].slice(0, 72)),
          );
      return 0;
    }
    case "pr":
      console.log(clean(await publish(p, id)));
      return 0;
    case "show":
      describe(p, p.read(id));
      return 0;
    case "approve":
      job = await operate(p, id, { step: value });
      if (value === "commit") job = await deliver(p, job);
      break;
    case "respond":
      job = await operate(p, id, { response: read(value) });
      break;
    case "feedback":
      job = await operate(p, id, { note: value });
      break;
    case "recheck":
      job = await operate(p, id, { recheck: true });
      break;
    default:
      throw new Error("Unknown command.");
  }
  describe(p, job);
  return Number(failed(job));
}

try {
  process.exitCode = await main();
} catch (e) {
  console.error("Fourline: " + message(e));
  process.exitCode = 1;
}
