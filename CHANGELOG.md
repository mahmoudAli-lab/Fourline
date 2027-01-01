# Changelog

## [0.7.0](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.7.0)

- Preview a task, file or issue with [plan-only mode](docs/planning.md). The default outline works offline for local tasks.
- Pre-authorize one low-risk issue for [autonomous execution](docs/autonomy.md) with scoped edits, Docker checks, spending limits and optional draft delivery. Restart uncommitted issues under supervision when needed.
- Follow updates, approve supervised jobs, give feedback and resume from a [local live dashboard](docs/live.md).
- Add [browser checks and screenshot reviews](docs/visual.md) for UI, UX and accessibility with explicit consent for automated image sharing.

Existing jobs retain their settings. Stop older workers before upgrading and use v0.7.0 or later on every machine that handles autonomous jobs or browser evidence.

## [0.6.0](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.6.0)

- Start or resume one supervised job with `fourline factory`. Choose a task, file or GitHub issue. Get the next action and stop reason in text or JSON. All four decisions still require explicit approval.
- Recover an interrupted automatic draft by reusing the approved remote commit or matching draft. Stop on conflicting branches or pull requests.
- Run automated reviewers concurrently and include separate UI and UX reviews alongside accessibility on interface changes. Capped jobs and manual responses retain sequential processing.
- Select `--auto-pr` or `--auto-merge` on new jobs to publish at commit approval. Automatic merging requires passing checks and an unchanged, eligible PR. Existing jobs and workflows default to local commits.

## [0.5.0](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.5.0)

- Run `npx fourline demo` to build a token budget check for a sample AI agent. The new [30-second walkthrough](assets/fourline-demo.gif) shows planning, a failing test, repair, review and a local commit. The demo scripts the approvals and model responses.
- Imported GitHub issues pause approvals and publication when their title or body changes. A refreshed job keeps the previous revision available. [Issue recovery](docs/operations.md#when-a-github-issue-changes)
- The runner can require [independent review](docs/providers.md#require-an-independent-reviewer). A passing review must match the current tree and round.
- Choose [Docker for checks](docs/runner-controls.md), track token usage and cost, set job limits or turn a failed CI run into a separate repair job. Existing version 1 configurations remain supported.
- Search the dashboard by changed file path and use Escape to clear a search. The CLI suggests a first job in empty projects.
- The [setup guide](docs/quickstart.md) covers Windows archive verification and reopening demo folders with spaces. Earlier demo repositories keep their original job names.

## [0.4.0](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.4.0)

- Replaced the Python runner with a TypeScript CLI on Node.js 22.14+. The runner has no runtime npm dependencies. Existing version 1 configuration, worktrees and jobs remain usable.
- Bundled twelve guided skills, the Claude Code marketplace and an offline dashboard. The runner takes changes through story, plan, checks and commit in separate Git worktrees.
- Added a prebuilt CLI archive. The offline demo creates a temporary shop, fails a regression test, repairs it and commits locally using scripted approvals and responses.

For upgrades, stop existing workers first. Check each pending job with `fourline status` and regenerate pending manual prompts with `fourline run ID`. See [the release notes](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.4.0).
