import { budgetStatus, paused, usageFor } from "./usage.js";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { asset, atomic, now, root, stat } from "./core.js";
import { pendingApproval, requireThat, type Job } from "./model.js";
import type { Project } from "./project.js";

export function hint(job: Job) {
  const { stage, id } = job;
  if (job.replacedBy) return "fourline show " + job.replacedBy;
  if (
    job.mode === "autonomous" &&
    !job.issueState &&
    job.stage !== "published" &&
    !(job.commit && !job.delivery)
  ) {
    if (
      paused(job) ||
      ["blocked", "declined", "needs-info"].includes(stage) ||
      (job.outputs.intake && job.outputs.intake.risk !== "low")
    )
      return job.issue && !job.commit
        ? "fourline refresh " + id + " --supervised"
        : "fourline show " + id;
    return "fourline factory --resume " + id;
  }
  if (job.delivery?.status === "needs-human") return job.pr ?? "fourline show " + id;
  if (job.issueState === "changed") return "fourline refresh " + id;
  if (job.issueState) return "fourline sync --issue " + job.issue;
  if (
    job.delivery &&
    (stage === "committed" ||
      job.delivery.status === "checking" ||
      (job.delivery.status === "draft" && job.delivery.mode === "merge"))
  )
    return "fourline run " + id;
  if (paused(job)) return "fourline usage " + id;
  if (job.waiting) return "fourline respond " + id + " reply.txt";
  const approval = pendingApproval(job);
  if (approval) return "fourline approve " + id + " " + approval;
  if (stage === "blocked" && job.commit) return "fourline show " + id;
  if (["needs-info", "declined", "blocked"].includes(stage))
    return "fourline feedback " + id + ' "Your clarification"';
  if (stage === "committed") return "git diff " + job.base.slice(0, 12) + ".." + job.branch;
  if (stage === "published") return job.pr ?? "";
  return "fourline run " + id;
}
export function brief(job: Job, details = false) {
  const { id, stage, waiting, round, branch, base, commit, updated, touched, issue } = job;
  const notes: Record<string, string> = {};
  if (details) {
    for (const [role, doc] of Object.entries(job.outputs)) {
      if (role !== "intake" && doc.summary) notes[role] = doc.summary;
      if (role === "review" && doc.planChanges) notes.planChanges = doc.planChanges;
    }
  }
  const { total } = usageFor([job]);
  const events = job.history.map(
    ({
      at,
      action,
      provider,
      passed,
      input_tokens,
      output_tokens,
      total_cost_usd,
      seconds,
      commands,
    }) => ({
      at,
      action,
      provider,
      passed,
      input_tokens,
      output_tokens,
      total_cost_usd,
      seconds: commands ? +commands.reduce((s, c) => s + c.seconds, 0).toFixed(2) : seconds,
    }),
  );
  return {
    id,
    mode: job.mode,
    stage,
    delivery: job.delivery && { mode: job.delivery.mode, status: job.delivery.status },
    pr: job.pr,
    waiting: job.issueState ? null : (waiting ?? null),
    issueState: job.issueState,
    replacedBy: job.replacedBy,
    independentReview: job.config.independentReview ?? false,
    execution: job.config.execution?.type ?? "host",
    usage: { ...total, ...budgetStatus(job, total) },
    budgetPause: paused(job),
    ci: job.ci ? { run: job.ci.run, categories: job.ci.categories } : undefined,
    round,
    branch,
    base,
    commit: commit ?? null,
    updated,
    touched: touched ?? null,
    issue: issue ?? null,
    title: job.request.split(/\r?\n/)[0].slice(0, 140),
    risk: job.outputs.intake?.risk ?? "unrated",
    next: hint(job),
    notes: details ? notes : undefined,
    events,
  };
}
function sample() {
  const data = JSON.parse(asset("sample.json")) as {
    generated: string;
    jobs: { updated: string; events: { at: string }[] }[];
  };
  const shift = Date.now() - Date.parse(data.generated);
  const move = (date: string) => new Date(Date.parse(date) + shift).toISOString();
  data.generated = now();
  for (const j of data.jobs) {
    j.updated = move(j.updated);
    for (const event of j.events) event.at = move(event.at);
  }
  return data;
}
export function board(project?: Project, output?: string, details = false, open = false) {
  const data = project
    ? {
        project: basename(project.root),
        generated: now(),
        details,
        jobs: project
          .list()
          .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))
          .map((j) => brief(j, details)),
      }
    : sample();
  const path =
    output !== undefined
      ? resolve(output)
      : project
        ? join(project.data, details ? "board-private.html" : "board.html")
        : join(mkdtempSync(join(tmpdir(), "fourline-")), "sample.html");
  const payload = JSON.stringify(data).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
  const logo = readFileSync(join(root, "assets", "fourline.png")).toString("base64");
  const html = asset("board.html")
    .replace("__FOURLINE_LOGO__", logo)
    .replace("__FOURLINE_DATA__", () => payload);
  if (output !== undefined) {
    requireThat(
      extname(path).toLowerCase() === ".html" && !stat(path),
      "Choose a new .html file for --output.",
    );
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, html, { flag: "wx", mode: 0o600 });
  } else atomic(path, html);
  const url = pathToFileURL(path).href;
  if (open) {
    const [cmd, ...args] =
      process.platform === "win32"
        ? ["explorer.exe", path]
        : [process.platform === "darwin" ? "open" : "xdg-open", url];
    const child = spawn(cmd, args, { stdio: "ignore", detached: true, shell: false });
    child.once("error", () => console.error("Open the dashboard URL in your browser."));
    child.unref();
  }
  return url;
}
