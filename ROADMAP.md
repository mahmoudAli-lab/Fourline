# Fourline roadmap

Fourline should let a developer answer three questions after an AI-assisted change. What did I approve? Which checks ran against which Git tree? Who reviewed it?

This is a sequence of priorities. Dates depend on validation and maintainer review. [Changelog](CHANGELOG.md) separates shipped behavior from work in progress.

## Available now

- **[Release v0.4.0](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.4.0)** includes the four CLI gates, per-job Git worktrees, a bounded repair loop, an offline dashboard and twelve portable skills.
- **[Source changes since v0.4.0](https://github.com/mahmoudAli-lab/Fourline/pull/5)** detect changed issue requirements and support a separate reviewer model. Build from source to use them.

## Next milestones

| Priority | What people should be able to do | How we will know it works |
| --- | --- | --- |
| 1 · First run | Try the CLI from public npm without a clone, token or API key. | On an empty machine with Node and Git, one command produces a failed test, a repair, a verified local commit and an HTML dashboard. Check Windows, macOS and Linux. |
| 2 · Controlled execution | Choose isolated checks, see usage and investigate a failed CI run. | [PR #6](https://github.com/mahmoudAli-lab/Fourline/pull/6) must preserve the approval boundaries, distinguish unknown cost from zero and require review of a repair. |
| 3 · Evidence | Explain an approval to another engineer after the fact. | A redacted export links each decision to its time, exact requirement revision, Git tree, checks, review route and resulting commit. Mark absent fields as unknown. Exclude source, secrets and raw logs by default. |
| 4 · Identity and integrity | Verify an approval beyond a local workstation. | Bind decisions to authenticated reviewers, retain evidence outside the working copy and demonstrate that altered, stale or incomplete records fail verification. |

**Trust boundary.** The CLI currently saves editable local history. A local Git author, a model name and a verified human approval are different kinds of evidence. A scripted demo cannot attest to a human decision.

## Help shape the next release

- Try the [demo](README.md#run-the-demo). Share your OS, Node and Git versions and the first confusing step in [Discussions](https://github.com/mahmoudAli-lab/Fourline/discussions). Omit prompts, tokens and project files.
- Pick a [starter issue](https://github.com/mahmoudAli-lab/Fourline/contribute) and follow the [contribution guide](CONTRIBUTING.md). Small improvements to onboarding and error recovery are welcome.
- Use [private reporting](SECURITY.md) for security issues.
