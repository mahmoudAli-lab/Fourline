# Fourline roadmap

Fourline should let a developer answer three questions after an AI-assisted change. What did I approve? Which checks ran against which Git tree? Who reviewed it?

This is a sequence of priorities. Dates depend on validation and maintainer review. [Changelog](CHANGELOG.md) separates shipped behavior from work in progress.

## Available now

- **[Fourline v0.7.0](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.7.0)** adds [plan-only and autonomous modes](docs/operations.md#choose-how-the-factory-runs), a [live dashboard](docs/live.md) and [browser evidence](docs/visual.md) for UI, UX and accessibility reviews. Supervised mode remains the default.
- **[Fourline v0.6.0](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.6.0)** adds [`fourline factory`](docs/operations.md#supervised-factory) for a task, file or GitHub issue. Resume one job, get parallel specialist reviews and choose local delivery, a draft PR or a guarded merge. Each path keeps the four approval decisions.
- **[Fourline v0.5.0](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.5.0)** includes the four CLI decisions, per-job Git worktrees, an offline dashboard and twelve portable skills. Run `npx fourline demo` to watch a failing test, repair and verified local commit.
- **[Review controls](docs/providers.md#require-an-independent-reviewer)** can require a separate reviewer. Imported GitHub issues pause for fresh approval if their requirements change.
- **[Runner controls](docs/runner-controls.md)** include optional Docker checks, token and cost reporting, budgets and CI repair jobs.

## Next milestones

| Priority | What people should be able to do | How we will know it works |
| --- | --- | --- |
| 1 · Evidence | Explain an approval to another engineer after the fact. | A redacted export links each decision to its time, exact requirement revision, Git tree, checks, review route and resulting commit. Mark absent fields as unknown. Exclude source, secrets and raw logs by default. |
| 2 · Identity and integrity | Verify an approval beyond a local workstation. | Bind decisions to authenticated reviewers, retain evidence outside the working copy and demonstrate that altered, stale or incomplete records fail verification. |

**Trust boundary.** The CLI currently saves editable local history. A local Git author, a model name and a verified human approval are different kinds of evidence. A scripted demo cannot attest to a human decision.

## Help shape the next release

- Try the [demo](README.md#run-the-demo). Share your OS, Node and Git versions and the first confusing step in [Discussions](https://github.com/mahmoudAli-lab/Fourline/discussions). Omit prompts, tokens and project files.
- Pick a [starter issue](https://github.com/mahmoudAli-lab/Fourline/contribute) and follow the [contribution guide](CONTRIBUTING.md). Small improvements to onboarding and error recovery are welcome.
- Use [private reporting](SECURITY.md) for security issues.
