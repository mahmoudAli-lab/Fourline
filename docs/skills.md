# Fourline skills

Each skill is a self-contained Markdown file. The main skill can guide a whole change on its own. The eleven specialists are useful for a narrower request. The host can perform different roles in one conversation. Selecting several skills does not start separate agents.

## Install once per project

Select one of the methods in the [README](../README.md#start-with-one-skill). For an explicit project-local install using Node.js, run one of these commands from the target project. Review any existing skill directories before installing.

```sh
# Just the workflow for Codex
npx skills@1.13.0 add mahmoudAli-lab/Fourline --skill fourline --agent codex --copy --project

# All guides for both hosts
npx skills@1.13.0 add mahmoudAli-lab/Fourline --skill '*' --agent claude-code codex --copy --project
```

To install from a download without using the repository name, replace the source argument with the path to the folder containing `skills/`. To load the Claude marketplace from a sibling checkout, use `claude plugin marketplace add ./Fourline` followed by `claude plugin install fourline@fourline-tools`. Avoid installing the plugin and direct copies for the same host.

### No installer

Copy the desired subfolders from `skills/` to your project's `.agents/skills/` for Codex or `.claude/skills/` for Claude Code. The result should look like `.agents/skills/fourline/SKILL.md`. Do not copy the whole repository inside a skills folder. Preserve custom guides and project instructions. Remove only the guides you added when uninstalling manually.

### Optional runner setup

`fourline init --skills` creates missing configuration and copies all twelve guides to both hosts. It leaves existing files untouched. If upgrading an older runner-oriented guide, compare it with [the current guide](../skills/fourline/SKILL.md) and merge local customizations. For an active runner job, explicitly request runner mode and specify the job ID.

## Skill catalog

| Guide | Request to try |
| --- | --- |
| [fourline](../skills/fourline/SKILL.md) | Guide a change from an issue to a reviewed local commit. |
| [fourline-analyst](../skills/fourline-analyst/SKILL.md) | Identify ambiguity in this token budget request. |
| [fourline-product-owner](../skills/fourline-product-owner/SKILL.md) | Turn this brief into observable acceptance criteria. |
| [fourline-architect](../skills/fourline-architect/SKILL.md) | Map each approved criterion to a file, check and rollback plan. |
| [fourline-backend](../skills/fourline-backend/SKILL.md) | Implement the approved retry behavior in our .NET service. |
| [fourline-frontend](../skills/fourline-frontend/SKILL.md) | Implement the approved React form states and accessible error reporting. |
| [fourline-qa](../skills/fourline-qa/SKILL.md) | Design boundary tests and distinguish verified results from unknowns. |
| [fourline-security](../skills/fourline-security/SKILL.md) | Review the tenant access rules in the proposed change. |
| [fourline-review](../skills/fourline-review/SKILL.md) | Compare the patch with the approved plan. |
| [fourline-devops](../skills/fourline-devops/SKILL.md) | Explain why this build failed before the tests ran. |
| [fourline-adr](../skills/fourline-adr/SKILL.md) | Draft a decision record for the retry key. |
| [fourline-handoff](../skills/fourline-handoff/SKILL.md) | Summarize the current decision, evidence and next step. |

## Try it in a project

Use the [agent brief](../README.md#first-task) in a disposable checkout. For a chat-only exercise, paste this JavaScript function. Explain that both arguments are validated nonnegative token counts, that `node --test` runs the tests, and that only the under-budget case is covered.

```js
export function canRun(requested, remaining) { return true; }
```

1. **Story** — with 1,000 tokens left, allow requests for 999 and 1,000 tokens and block a request for 1,001. Correct any misunderstandings before accepting.
2. **Plan** — inspect the proposed comparison and test files. Accept only the agreed scope.
3. **Checks** — review the patch and commands. The over-budget test should fail on the original function. Check that the implementation also allows an exact fit. In chat, apply the reviewed patch yourself and share redacted test results. Say explicitly when a check has not run.
4. **Commit** — inspect the resulting diff, evidence and review. Decide whether to commit. A chat-only assistant can draft the message. Publication remains a separate human decision.

For .NET use the solution's actual test command. For React use the project's noninteractive test script. For a mixed project approve both commands and their working directories. An assistant should never claim an unobserved pass.

For long-running guided work, use `fourline-handoff` before ending the session. Recheck the branch, patch and evidence on resumption. If you need enforced gates from the beginning, start a [runner job](quickstart.md) from a committed baseline instead. The two modes have separate state.

## How runner review works

A job keeps its story and plan as separate artifacts. On review, Fourline asks for an explanation of what differed from the plan. A reviewer can return the following JSON.

```json
{
  "verdict": "pass",
  "summary": "The retry and cross-customer tests cover both acceptance criteria.",
  "planChanges": "Retry tests moved into RetryTests.cs to keep the checkout fixture small. The API is unchanged."
}
```

The optional `planChanges` field accepts up to 4,000 characters for the code review role. It appears in `pull-request.md` and the private dashboard. A missing comparison means the reviewer did not supply one. Check the actual patch yourself. An unmet criterion or new scope needs a `changes` verdict. After upgrading, refresh any pending manual review with `fourline run ID` before submitting the answer.

## What we learned from ZazenCodes

[ZazenCodes’ skills collection](https://github.com/zazencodes/skills) helped shape these guides. The following links show the original patterns and the choices made here.

| Reference | Fourline’s implementation |
| --- | --- |
| [Spec writing](https://github.com/zazencodes/skills/tree/main/skills/spec-writing) | Keep the approved plan separate from review findings and include departures in the PR draft. |
| [Architecture decisions](https://github.com/zazencodes/skills/tree/main/skills/adr) | Draft a decision only when it matters to future maintainers. Identify rejected choices and unknowns. |
| [Agent setup](https://github.com/zazencodes/skills/tree/main/skills/init-agents-md) | Consult existing team instructions and decisions. Setup leaves those files untouched. |
| [Short summaries](https://github.com/zazencodes/skills/tree/main/skills/tldr) | Lead with the next human decision and distinguish observed checks from proposed work. |

Fourline ships its own prompts. The guides require no scripts. The optional skills CLI and plugin marketplace download files when you choose those installation methods.
