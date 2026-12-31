import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { atomic, git, json, stat } from "./core.js";
import { create, operate } from "./engine.js";
import { requireThat, type Role } from "./model.js";
import { defaults, Project } from "./project.js";
import type { Invoke } from "./providers.js";

const underBudget = "test('under budget', () => assert.equal(canRun(999, 1000), true));";

const responses: Partial<Record<Role, unknown>> = {
  intake: {
    decision: "accept",
    risk: "medium",
    area: "backend",
    summary: "The agent currently accepts every request. Check the remaining token budget first.",
  },
  story:
    "As an agent operator I want to block requests that exceed the remaining budget.\n\nWith 1,000 tokens left:\n- AC1. Allow 999 tokens.\n- AC2. Allow 1,000 tokens.\n- AC3. Block 1,001 tokens.",
  plan: "Update canRun in agent.mjs. Test requests below, at and above the budget in agent.test.mjs. No model call is needed.",
  backend: {
    summary: "Compare the requested tokens with the remaining budget before allowing a request.",
    edits: [
      {
        path: "agent.mjs",
        before: "return true;",
        after: "return requested < remaining;",
      },
    ],
  },
  tests: {
    summary: "Keep the existing under-budget test and cover an exact fit and an overrun.",
    edits: [
      {
        path: "agent.test.mjs",
        before: underBudget,
        after: [
          underBudget,
          "test('exact fit', () => assert.equal(canRun(1000, 1000), true));",
          "test('over budget', () => assert.equal(canRun(1001, 1000), false));",
        ].join("\n"),
      },
    ],
  },
  repair: {
    summary: "Allow requests that use exactly the remaining tokens.",
    edits: [{ path: "agent.mjs", before: "requested < remaining", after: "requested <= remaining" }],
  },
  review: {
    summary: "The agent accepts an exact fit and rejects an overrun. All three cases match AC1–AC3.",
    planChanges: "The repair made the comparison inclusive. No extra files changed.",
    verdict: "pass",
  },
  security: {
    summary: "Local comparison of validated token counts only. No API calls or credentials.",
    verdict: "pass",
  },
};
const fixture: Invoke = (_job, role) => {
  const reply = responses[role];
  requireThat(reply, "Unexpected demonstration role " + role);
  return { raw: typeof reply === "string" ? reply : json(reply) };
};

export async function demo(dir?: string) {
  const path =
    dir === undefined
      ? join(realpathSync(mkdtempSync(join(tmpdir(), "fourline-"))), "agent")
      : resolve(dir);
  requireThat(!stat(path), path + " exists. Choose a new directory with demo --dir.");
  for (let p = dirname(path); ; p = dirname(p)) {
    requireThat(
      !stat(join(p, ".git")) && !stat(p)?.isSymbolicLink(),
      "Choose a demo directory outside an existing Git repository or linked folder.",
    );
    if (p === dirname(p)) break;
  }
  mkdirSync(path, { recursive: true });
  const root = realpathSync(path);
  git(root, "init", "-b", "main");
  for (const [k, v] of Object.entries({
    "user.name": "Fourline demo",
    "user.email": "demo@example.invalid",
    "commit.gpgsign": "false",
    "core.autocrlf": "false",
  }))
    git(root, "config", "--local", k, v);
  atomic(
    join(root, "agent.mjs"),
    "export function canRun(requested, remaining) {\n  return true;\n}\n",
  );
  atomic(
    join(root, "agent.test.mjs"),
    [
      "import assert from 'node:assert/strict';",
      "import test from 'node:test';",
      "import { canRun } from './agent.mjs';",
      "",
      underBudget,
      "",
    ].join("\n"),
  );
  atomic(
    join(root, ".fourline", "config.json"),
    json({ ...defaults("node"), checks: [["{node}", "--test", "agent.test.mjs"]] }),
  );
  atomic(
    join(root, ".fourline", "context.md"),
    "Inputs are validated nonnegative integer token counts. Keep canRun pure.\n",
  );
  git(root, "add", ".");
  git(root, "commit", "-m", "Set up the sample AI agent");
  const project = new Project(root),
    id = "token-budget";
  let job = await create(
    project,
    id,
    "Block AI requests over the remaining token budget. Allow an exact fit.",
    { include: ["agent.mjs", "agent.test.mjs"] },
  );
  console.log("Fourline • AI software factory • offline demo");
  console.log("Task     " + job.request);
  console.log("Scripted model responses and approvals • real Git and Node tests");
  for (const step of [undefined, "story", "plan", "checks", "checks", "commit"]) {
    job = await operate(project, id, { step, fixture });
    console.log(
      "  " + (step ?? "start").padEnd(8) + " -> " + job.stage.padEnd(17) + " round " + job.round,
    );
    if (step === "checks") {
      const result = job.history.findLast((event) => event.action === "checks");
      if (result?.passed === false && job.stage === "approve-checks") {
        console.log("  FAIL     The agent blocked 1,000 tokens with 1,000 left.");
        console.log("  REPAIR   Change < to <= and review the patch again.");
      }
      if (result?.passed === true)
        console.log(
          "  PASS     All 3 cases passed. Review the tested tree " +
            job.verifiedTree?.slice(0, 10) +
            ".",
        );
    }
  }
  const attempts = job.history.filter((event) => event.action === "checks");
  requireThat(
    job.stage === "committed" &&
      job.round === 2 &&
      attempts.length === 2 &&
      attempts[0]?.passed === false &&
      attempts[1]?.passed === true &&
      attempts[1]?.tree === job.verifiedTree,
    "Demo did not complete as expected. Inspect the check logs.",
  );
  return { job, project };
}
