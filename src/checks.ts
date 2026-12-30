import { join } from "node:path";
import { atomic, childEnv, clean, duration, execute, message } from "./core.js";
import { requireThat, type Job } from "./model.js";
import type { Project } from "./project.js";
import { changed, verify } from "./workspace.js";

export function runChecks(project: Project, job: Job) {
  const root = verify(job),
    cfg = job.config;
  requireThat(job.authorizedTree === job.tree, "This tree has no approval to execute checks.");
  const log = join(project.files(job.id), "checks-" + job.round + ".log");
  const records: string[] = [],
    findings: string[] = [];
  job.checkSummary = [];
  for (const argv of cfg.checks) {
    const start = performance.now();
    let exit: number, output: string;
    try {
      const result = execute(argv, root, {
        env: childEnv(),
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
    } catch (e) {
      exit = -1;
      output = message(e);
    }
    const seconds = duration(start);
    const label = JSON.stringify(argv);
    records.push(
      "$ " + label + "\nexit=" + exit + "  duration=" + seconds + "s\n" + output.slice(-60000) + "\n",
    );
    atomic(log, records.join("\n"));
    verify(job);
    job.checkSummary.push({ argv, exit, seconds });
    if (exit) {
      findings.push(
        label + " exited " + exit + "." + (cfg.shareFailureOutput ? "\n" + output.slice(-3500) : ""),
      );
      break;
    }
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
  for (const c of job.checkSummary)
    lines.push("- Passed " + JSON.stringify(c.argv) + " (" + c.seconds + "s)");
  lines.push("", "## Review", "", "Risk assessed as **" + docs.intake!.risk + "**.", "");
  if (job.config.independentReview) lines.push("Independent review required for this Git tree.", "");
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
