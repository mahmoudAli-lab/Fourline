# Changelog

## Unreleased

- Imported GitHub issues now pause approvals and publication when their title or body changes. A refreshed job keeps the previous revision available. [PR #5](https://github.com/mahmoudAli-lab/Fourline/pull/5)
- The runner can require independent review, including a different model family for CLI routes. A passing review must match the current tree and round. [Provider setup](docs/providers.md#require-an-independent-reviewer)
- The source demo explains the failed boundary check and prints the verified tree after repair. The README includes a 30-second walkthrough and a one-command trial of the GitHub release.
- Maintainers can prepare and test an unscoped npm archive separately from the GitHub package. Preparing an archive does not publish it.

## [0.4.0](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.4.0)

- Replaced the Python runner with a TypeScript CLI on Node.js 22.14+. The runner has no runtime npm dependencies. Existing version 1 configuration, worktrees and jobs remain usable.
- Bundled twelve guided skills, the Claude Code marketplace and an offline dashboard. The runner takes changes through story, plan, checks and commit in separate Git worktrees.
- Added a prebuilt CLI archive. The offline demo creates a temporary shop, fails a regression test, repairs it and commits locally using scripted approvals and responses.

For upgrades, stop existing workers first. Check each pending job with `fourline status` and regenerate pending manual prompts with `fourline run ID`. See [the release notes](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.4.0).
