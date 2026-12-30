import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { atomic, git, json, stat } from "./core.js";
import { create, operate } from "./engine.js";
import { requireThat, type Role } from "./model.js";
import { defaults, Project } from "./project.js";
import type { Invoke } from "./providers.js";

const responses: Partial<Record<Role, unknown>> = {
  intake: {
    decision: "accept",
    risk: "medium",
    area: "backend",
    summary: "The shipping rule excludes the threshold.",
  },
  story:
    "As a shopper I receive free shipping from 5,000 cents.\n\n- AC1. 4,999 costs 450.\n- AC2. 5,000 costs zero.\n- AC3. 5,001 remains free.",
  plan: "Use an inclusive comparison in shippingFee. Keep integer cents and test below, at and above the threshold.",
  backend: {
    summary: "Document the threshold. The comparison still needs checking.",
    edits: [
      {
        path: "shipping.mjs",
        before: "export function",
        after: "// Free from 5,000 cents.\nexport function",
      },
    ],
  },
  tests: {
    summary: "Add a regression test at the exact boundary.",
    edits: [
      {
        path: "shipping.test.mjs",
        before: "test('above'",
        after: "test('exact', () => assert.equal(shippingFee(5000), 0));\ntest('above'",
      },
    ],
  },
  repair: {
    summary: "Include the exact threshold.",
    edits: [{ path: "shipping.mjs", before: "totalCents > 5000", after: "totalCents >= 5000" }],
  },
  review: {
    summary: "The staged comparison and three boundary tests match AC1–AC3.",
    planChanges: "The repair completed the planned comparison. No extra scope.",
    verdict: "pass",
  },
  security: {
    summary: "Only a comparison changed. No new data access or logging.",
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
      ? join(realpathSync(mkdtempSync(join(tmpdir(), "fourline-"))), "shop")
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
    join(root, "shipping.mjs"),
    "export function shippingFee(totalCents) {\n  return totalCents > 5000 ? 0 : 450;\n}\n",
  );
  atomic(
    join(root, "shipping.test.mjs"),
    [
      "import assert from 'node:assert/strict';",
      "import test from 'node:test';",
      "import { shippingFee } from './shipping.mjs';",
      "",
      "test('below', () => assert.equal(shippingFee(4999), 450));",
      "test('above', () => assert.equal(shippingFee(5001), 0));",
      "",
    ].join("\n"),
  );
  atomic(
    join(root, ".fourline", "config.json"),
    json({ ...defaults("node"), checks: [["{node}", "--test", "shipping.test.mjs"]] }),
  );
  atomic(join(root, ".fourline", "context.md"), "Use whole cents. Keep the public API stable.\n");
  git(root, "add", ".");
  git(root, "commit", "-m", "Set up shipping example");
  const project = new Project(root),
    id = "free-shipping";
  let job = await create(
    project,
    id,
    "Offer free shipping at 5,000 cents or more. Keep the 450-cent fee below that.",
    { include: ["shipping.mjs", "shipping.test.mjs"] },
  );
  console.log("Offline demo • scripted responses and approvals • real Git and Node tests");
  for (const step of [undefined, "story", "plan", "checks", "checks", "commit"]) {
    job = await operate(project, id, { step, fixture });
    console.log(
      "  " + (step ?? "start").padEnd(8) + " -> " + job.stage.padEnd(17) + " round " + job.round,
    );
    if (step === "checks") {
      const result = job.history.findLast((event) => event.action === "checks");
      if (result?.passed === false && job.stage === "approve-checks")
        console.log("  FAIL     At 5,000 cents the shopper paid 450. Recheck the repaired patch.");
      if (result?.passed === true)
        console.log(
          "  PASS     Below, at and above the threshold. Review the tested tree " +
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
