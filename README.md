# Fourline

**Fourline is an AI software factory for Claude Code, Codex and ChatGPT.** Give it a bug report or feature request. It plans the change, writes code and tests, and repairs failures. You decide what runs and what gets committed.

Use a [guided skill](#start-with-one-skill) in your assistant or the [TypeScript CLI](#install-the-optional-runner) to save progress and require approval at each step.

## Run the demo

You need Node.js 22.14+ and Git 2.31+. No clone, account or API key required.

```sh
npx fourline demo
```

Fourline creates a temporary repository and runs real tests with scripted model replies and approvals. The commit stays local.

![Fourline demo showing a failed boundary test, the corrected patch and both test runs in the dashboard](assets/fourline-demo.gif)

Open the **Dashboard** link printed in your terminal. The first patch rejects a request for 1,000 tokens when exactly 1,000 remain. After Fourline changes `<` to `<=`, all three tests pass.

## Start with one skill

Each of the [12 skills](docs/skills.md#skill-catalog) works without the CLI. The main skill guides a change from request to review. Pauses depend on your assistant following the instructions and the permissions you grant it.

**Claude Code or Codex** · Run this in your project and select your assistant. To try the demo task yourself, use the folder printed next to **Demo repo**.

```sh
npx skills@1.13.0 add mahmoudAli-lab/Fourline --skill fourline
```

Start with `/fourline` in Claude Code or `$fourline` in Codex.

**ChatGPT or another chat** · Attach [SKILL.md](skills/fourline/SKILL.md) and share only the relevant code you have permission to send.

<details>
<summary>Install the Claude Code plugin or copy a skill by hand</summary>

To install all 12 skills as a plugin, run these commands in a terminal and start with `/fourline:fourline` in Claude Code.

```sh
claude plugin marketplace add mahmoudAli-lab/Fourline
claude plugin install fourline@fourline-tools
```

For a manual install, copy [skills/fourline/](skills/fourline/) to `.claude/skills/fourline/` for Claude Code or `.agents/skills/fourline/` for Codex. [Installation options](docs/skills.md#install-once-per-project)

</details>

### First task

Try this prompt in the demo project or paste it into chat with the [sample function](docs/skills.md#try-it-in-a-project).

> Use Fourline in guided mode. Add a token budget check to `canRun`. With 1,000 tokens left, allow 999 and 1,000 but block 1,001. Add tests for all three cases. Start with the story and wait for my approval.

Check that the story allows an exact fit before moving on to the plan.

## Install the optional runner

The [Fourline CLI on npm](https://www.npmjs.com/package/fourline) runs each job in a separate Git worktree and records what you approved. It adds no runtime dependency to your application.

```sh
npm install --global --ignore-scripts fourline@0.7.0
fourline --version
```

To skip the global install, substitute `npx fourline@0.7.0` for `fourline` in the examples below.

<details>
<summary>Install from GitHub Releases, GitHub Packages or source</summary>

The [GitHub release](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.7.0) works without a GitHub login. On Windows, you can [verify the download in PowerShell](docs/quickstart.md#verify-the-cli-download-in-powershell) before installing.

```sh
npm install --global --ignore-scripts https://github.com/mahmoudAli-lab/Fourline/releases/download/v0.7.0/mahmoudali-lab-fourline-0.7.0.tgz
```

For **GitHub Packages**, enter a classic personal access token with `read:packages` at the password prompt. Keep tokens out of commands and repository files.

```sh
npm login --scope=@mahmoudali-lab --auth-type=legacy --registry=https://npm.pkg.github.com
npm install --global --ignore-scripts @mahmoudali-lab/fourline@0.7.0
```

To build from source or install offline, follow the [setup guide](docs/quickstart.md).

</details>

## Use Fourline in a project

Start in a trusted Git repository with at least one commit.

1. Run `fourline init` once to create the project settings.
2. Review the provider and check commands in `.fourline/config.json`. [Configure your stack](docs/quickstart.md#4-set-up-an-existing-git-project) to match your CI.
3. Run `fourline doctor` to check the configuration and required tools.

### Start a supervised job

Replace `src/booking.ts` with a tracked file in your project. Repeat `--include` to add relevant tests or other source files. The job starts from the current commit, leaving uncommitted edits in your original checkout.

```sh
fourline factory "Allow same-day bookings, reject reversed dates and add tests" --id dates --include src/booking.ts
```

Follow **Next** in the terminal. With the default [manual provider](docs/providers.md#manual-chatgpt-claude-or-another-assistant), review each `prompt.md` before sharing it with your assistant. Save only the answer as `reply.txt` in your original checkout, then run `fourline respond dates reply.txt`.

To automate replies instead, [configure Claude Code, Codex or another provider](docs/providers.md) before creating the job. Automated calls may incur charges.

### Review each decision

Use only the command for the decision currently waiting for you.

| Decision | What to check | Approve when ready |
| --- | --- | --- |
| Story | Does the request allow equal dates and reject reversed dates? | `fourline approve dates story` |
| Plan | Which files will change and which cases will the tests cover? | `fourline approve dates plan` |
| Checks | Are the patch and proposed commands safe to run? | `fourline approve dates checks` |
| Commit | Did checks and reviews pass on the patch you want to keep? | `fourline approve dates commit` |

If a repair changes the patch, Fourline asks you to review it again before rerunning checks. The commit stays local by default.

Use `fourline show dates` to inspect the job or `fourline factory --resume dates` to [continue from the last step](docs/operations.md#supervised-factory).

### Start from a GitHub issue

To start the booking change from an issue instead, sign in to the GitHub CLI and confirm you can push to the repository. Replace `42` and the file path with your own. For manual and direct API providers, include all relevant tracked files on the first run. Fourline saves that selection with the job.

```sh
fourline factory --issue 42 --include src/booking.ts --auto-pr
```

**With `--auto-pr`, approving the commit pushes the branch and opens a draft PR.** Check the target branch and PR text before approving. Omit the flag for local work. The separate `--auto-merge` option also attempts a squash merge for eligible changes after local and GitHub checks pass. Read the [delivery rules](docs/operations.md#automatic-github-delivery) before enabling it.

## Explore the dashboard

Run `fourline board --live --open` to follow progress, review patches and approve supervised jobs. Keep the local link private and stop the server with Ctrl+C. For a read-only HTML snapshot, use `fourline board --open`. Explore six sample jobs with `fourline board --sample --open`.

## Choose how much to automate

Supervised mode is the default. Try a read-only plan from any Git project with a commit, even before running `fourline init`.

```sh
fourline factory "Keep filters when returning to search results" --mode plan-only
```

| Goal | Start here |
| --- | --- |
| Preview a task without creating a job or branch | [Plan-only mode](docs/planning.md) |
| Authorize one low-risk issue to become a draft PR | [Autonomous mode](docs/autonomy.md) |
| Watch jobs, approve a patch, give feedback or resume work | [Live dashboard](docs/live.md) |
| Test a keyboard flow and review screenshots at two screen sizes | [Browser reviews](docs/visual.md) |

## More ways to use Fourline

| Goal | Guide |
| --- | --- |
| Run code, security, UI, UX and accessibility reviews in parallel when relevant | [Specialist reviewers](docs/providers.md#parallel-reviewers) |
| Run a Blood compiler check and VM tests in a separate worktree | [Blood project walkthrough](docs/blood.md) |
| Build with Claude Code and require Codex to review the patch | [Independent review](docs/providers.md#require-an-independent-reviewer) |
| Investigate a failed GitHub Actions run or a redacted CI log | [CI repair jobs](docs/runner-controls.md#turn-failed-ci-into-a-repair-job) |
| Track token use and set spending limits | [Usage and budgets](docs/runner-controls.md#track-usage-and-set-limits) |
| Run project checks in a container | [Docker setup](docs/runner-controls.md#choose-a-check-environment) |
| Trace a job from request to branch | [Workflow diagram](docs/architecture.md#runner-workflow-from-task-to-branch) |

## Before using it with private code

A Git worktree separates files and branches. Host checks run project code with your account’s permissions. Docker isolation covers check commands only. Review prompts before sharing them and keep job files, logs and dashboards private.

The CLI records approval times, Git tree IDs and check results locally. Those records are editable and do not authenticate the approver. Keep protected pull request reviews and CI records for formal sign-off. [Security guide](SECURITY.md)

## Origins and contributions

Fourline draws on Qudrat Ullah’s [freeCodeCamp article](https://www.freecodecamp.org/news/how-to-build-software-factory-with-claude-code/), the [ZazenCodes video](https://www.youtube.com/watch?v=RiaTyJ2POVo) and the [ZazenCodes skills collection](https://github.com/zazencodes/skills). See the [design notes](docs/architecture.md#design-sources) for how Fourline builds on those ideas.

[Discussions](https://github.com/mahmoudAli-lab/Fourline/discussions) · [Contributing](CONTRIBUTING.md) · [Good first issues](https://github.com/mahmoudAli-lab/Fourline/contribute) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
