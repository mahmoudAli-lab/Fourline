import { beginVisual } from "./visual.js";
import { dockerSession, isolationLabel } from "./isolation.js";
import { join } from "node:path";
import { atomic, childEnv, clean, duration, execute, message } from "./core.js";
import { requireThat, type Job } from "./model.js";
import type { Project } from "./project.js";
import { changed, verify } from "./workspace.js";

export function runChecks(project: Project, job: Job, beforeMerge = false) {
  const root = verify(job),
    cfg = job.config;
  requireThat(job.authorizedTree === job.tree, "This tree has no approval to execute checks.");
  const log = join(
    project.files(job.id),
    (beforeMerge ? "premerge-" : "checks-") + job.round + ".log",
  );
  const records: string[] = [],
    findings: string[] = [];
  job.checkSummary = [];
  const capture = beginVisual(project, job, beforeMerge);
  let session: ReturnType<typeof dockerSession> | undefined;
  try {
    if (cfg.execution) {
      records.push(isolationLabel(cfg.execution) + "\n");
      session = dockerSession(job, cfg.execution);
      records.push("Image " + session.image + "\n");
    }
    for (const argv of cfg.checks) {
      const start = performance.now();
      let exit: number, output: string;
      try {
        const result = session
          ? session.run(argv)
          : execute(argv, root, {
              env: { ...childEnv(), ...(argv === cfg.checks.at(-1) ? capture?.env : {}) },
              check: false,
              timeout: cfg.timeoutSeconds,
            });
        output = clean(result.stdout + "\n" + result.stderr);
        exit = result.code;
        if (
          (argv.includes("unittest") && /\bRan 0 tests? in\b/.test(output)) ||
          /^(?:#|ℹ) tests 0\s*$/m.test(output)
        ) {
          exit = 1;
          output += "\nNo tests discovered. Check the discovery directory.";
        }
        if (!exit && argv === cfg.checks.at(-1)) capture?.finish();
      } catch (e) {
        if (session) throw e;
        exit = -1;
        output = message(e);
      }
      const seconds = duration(start);
      const label = JSON.stringify(argv);
      records.push(
        "$ " +
          label +
          "\nexit=" +
          exit +
          "  duration=" +
          seconds +
          "s\n" +
          output.slice(-60000) +
          "\n",
      );
      atomic(log, records.join("\n"));
      verify(job);
      job.checkSummary.push({ argv, exit, seconds });
      if (exit) {
        findings.push(
          label +
            " exited " +
            exit +
            "." +
            (cfg.shareFailureOutput ? "\n" + output.slice(-3500) : ""),
        );
        break;
      }
    }
  } finally {
    session?.close();
  }
  job.lastLog = log;
  return findings;
}

export function report(job: Job) {
  const docs = job.outputs;
  const lines = [
    "# " +
      job.request
        .split("\n")[0]
        .replace(/^[# ]+/, "")
        .slice(0, 130),
    "",
    "## Acceptance criteria",
    "",
    docs.story!.summary,
    "",
    "## Implementation",
    "",
  ];
  for (const r of ["backend", "frontend", "tests", "repair"] as const) {
    if (docs[r]) lines.push("**" + r + "**", "", docs[r].summary, "");
  }
  if (docs.review?.planChanges)
    lines.push("## Changes from the approved plan", "", docs.review.planChanges, "");
  lines.push("## Files", "", ...changed(job).map((n) => "- `" + n + "`"), "", "## Checks", "");
  if (job.config.execution) lines.push("Checks ran in Docker with networking disabled.", "");
  for (const c of job.checkSummary)
    lines.push("- Passed " + JSON.stringify(c.argv) + " (" + c.seconds + "s)");
  lines.push("", "## Review", "", "Risk assessed as **" + docs.intake!.risk + "**.", "");
  if (job.config.independentReview)
    lines.push("Independent review required for this Git tree.", "");
  for (const r of job.reviewers) {
    const provider = job.history.findLast((e) => e.action === r)?.provider;
    const label = job.config.independentReview ? r + " (" + provider + ")" : r;
    lines.push("**" + label + "**", "", docs[r]!.summary, "");
  }
  if (job.issue) lines.push("Closes #" + job.issue, "");
  return [
    ...lines,
    "## Human review",
    "",
    "- [ ] Verify the diff and acceptance criteria.",
    "- [ ] Confirm compatibility, deployment and rollback.",
    "- [ ] Confirm remote CI and required approvals before merge.",
    "",
  ].join("\n");
}
