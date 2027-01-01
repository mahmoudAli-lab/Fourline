import { createHash } from "node:crypto";
import { join } from "node:path";
import { message, read, stat } from "./core.js";
import { hint } from "./dashboard.js";
import { deliver } from "./delivery.js";
import { create, operate } from "./engine.js";
import { sync } from "./github.js";
import { pendingApproval, requireThat, reviewers, type Job, type Options } from "./model.js";
import { jobId, type Project } from "./project.js";
import { providerFor } from "./review.js";
import { paused } from "./usage.js";

type Settings = Pick<
  Options,
  | "include"
  | "provider"
  | "reviewer"
  | "independentReview"
  | "reviewModel"
  | "delivery"
  | "autonomous"
>;
interface Input {
  task?: string;
  file?: string;
  id?: string;
  issue?: string;
  resume?: string;
  mode?: string;
  settings: Settings;
}

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

// Replaying a request must never silently switch the saved provider, context
// or publication policy. A named resume explicitly uses the saved settings.
function checkSettings(job: Job, opts: Settings) {
  const cfg = job.config;
  const include = opts.include && [...new Set(opts.include)];
  requireThat(
    (job.mode === "autonomous") === !!opts.autonomous &&
      job.delivery?.mode === opts.delivery &&
      (!opts.provider || opts.provider === cfg.provider) &&
      (!opts.reviewer || reviewers.every((r) => providerFor(job, r) === opts.reviewer)) &&
      (!opts.independentReview || cfg.independentReview) &&
      (opts.reviewModel === undefined || cfg.reviewModel === opts.reviewModel) &&
      (!include ||
        (include.length === job.include.length && include.every((p, i) => p === job.include[i]))),
    "Options differ from saved job " +
      job.id +
      ". Inspect fourline show " +
      job.id +
      " before using fourline factory --resume " +
      job.id +
      " with its saved settings.",
  );
}

async function select(project: Project, input: Input) {
  const { task, file, issue, resume, settings } = input;
  requireThat(
    input.mode === undefined || input.mode === "supervised" || input.mode === "autonomous",
    "Choose --mode supervised, plan-only or autonomous.",
  );
  requireThat(
    [task, file, issue, resume].filter((s) => s !== undefined).length === 1,
    "Provide exactly one task, --file PATH, --issue NUMBER or --resume ID.",
  );
  requireThat(
    input.id === undefined || task !== undefined || file !== undefined,
    "--id is only for a local task or file.",
  );
  if (resume !== undefined) {
    requireThat(
      Object.values(settings).every((v) => v === undefined),
      "--resume uses saved settings. Only the matching mode and --json may accompany it.",
    );
    const saved = project.read(jobId(resume));
    requireThat(
      !input.mode || input.mode === saved.mode,
      "Cannot change the saved execution mode.",
    );
    return saved;
  }
  if (input.mode === "autonomous") {
    requireThat(
      (issue !== undefined || (input.id && task !== undefined)) &&
        (!settings.delivery || (issue !== undefined && settings.delivery === "draft")) &&
        Object.entries(settings).every(([k, v]) => k === "delivery" || v === undefined),
      "Autonomous mode requires an authorized issue or named local task. No overrides or auto-merge.",
    );
    settings.autonomous = true;
  }
  if (issue !== undefined) {
    requireThat(
      /^[1-9]\d*$/.test(issue) && Number.isSafeInteger(Number(issue)),
      "Supply a positive GitHub issue number.",
    );
    // sync follows refresh links. The active revision may be gh-42-r2.
    const [job] = await sync(project, { ...settings, issue: Number(issue) });
    checkSettings(job, settings);
    return job;
  }

  const request = (file === undefined ? task! : read(file)).trim();
  const id = jobId(input.id ?? "task-" + digest(request).slice(0, 12));
  requireThat(
    !/^gh-\d+(-r\d+)?$/.test(id),
    "Choose a local ID outside the GitHub issue namespace.",
  );
  if (!stat(join(project.files(id), "job.json"))) return create(project, id, request, settings);
  const job = project.read(id);
  requireThat(
    !job.issue && !job.ci && job.request === request,
    "Job " + id + " has a different request. Choose another --id.",
  );
  checkSettings(job, settings);
  return job;
}

// The engine and delivery adapter own all state changes. Never synthesize
// an approval or drain the queue just because a request was repeated.
export async function factory(
  project: Project,
  input: Input,
): Promise<{ job: Job; error?: string }> {
  const selected = await select(project, input);
  if (input.issue !== undefined && selected.issueState) return { job: selected };
  try {
    const current = await operate(project, selected.id, {
      expectedUpdate: selected.updated,
      autonomous: selected.mode === "autonomous",
    });
    return { job: await deliver(project, current) };
  } catch (error) {
    // A provider or network failure can follow a persisted transition.
    return { job: project.read(selected.id), error: message(error) };
  }
}

// Keep job text, prompts, model output and command logs out of machine output.
export function factoryStatus(job: Job, error?: string) {
  const approval = pendingApproval(job);
  const delivery = job.delivery?.status;
  function reason() {
    if (job.issueState) return "issue-" + job.issueState;
    if (paused(job)) return "budget-paused";
    if (error) return "error";
    if (job.waiting) return "manual-response";
    if (approval) return "approval-required";
    if (delivery === "checking") return "waiting-for-ci";
    if (delivery === "needs-human" || delivery === "merged") return delivery;
    return job.stage;
  }
  const stopReason = reason();
  return {
    id: job.id,
    mode: job.mode,
    policyId: job.policy?.fingerprint,
    issue: job.issue ?? null,
    revision: job.issueDigest ?? digest(job.request),
    base: job.base,
    branch: job.branch,
    tree: job.tree,
    round: job.round,
    stage: job.stage,
    stopReason,
    approval: stopReason === "approval-required" ? approval : null,
    waiting: stopReason === "manual-response" ? job.waiting : null,
    next: stopReason === "error" ? "fourline show " + job.id : hint(job),
    delivery: job.delivery?.mode ?? "local",
    deliveryStatus: delivery ?? null,
    commit: job.commit ?? null,
    pr: job.pr ?? null,
  };
}
