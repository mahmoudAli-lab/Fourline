# Fourline

**Fourline is an AI software factory for Claude Code, Codex and ChatGPT.** Plan, build, test, repair and review changes with 12 skills and an optional TypeScript CLI.

Start with a bug report or feature request. You approve the story and plan, review the patch before checks run and decide whether to commit. If a repair changes the patch, you review it again.

![Fourline in 30 seconds. Approve a story and plan, catch a shipping bug, recheck the repair, then inspect the local commit and both attempts on the dashboard.](assets/fourline-demo.gif)

## Run the demo

A customer spends exactly $50 and still pays $4.50 for shipping. Watch Fourline catch the bug, repair the comparison and rerun the tests in a temporary Git repository.

With Node.js 22.14+ and Git 2.31+, run [Fourline from npm](https://www.npmjs.com/package/fourline). No clone, account or API key is required.

```sh
npx fourline demo
```

Open the **Dashboard** link to compare the failed test with the passing repair. The demo scripts the model responses and approvals. Git, the tests and the local commit run for real. Nothing is pushed. [Walk through the four decisions](#try-a-real-git-workflow-offline).

## Use Fourline in a project

### Fix a bug with Claude Code or Codex

[Install the Fourline skill](#start-with-one-skill) in your project. Start it with `/fourline` in Claude Code or `$fourline` in Codex and give it a brief like this.

> A customer who retries checkout after a timeout sometimes gets two orders. Reuse the original order when the same request is retried. Add a test showing that a genuinely new order still works. Stop after the story so I can check the requirements.

Review the two cases before planning starts. In guided mode, the assistant follows the skill instructions and uses the tools you allow.

### Add a feature with ChatGPT

Open a terminal in the folder printed next to **Demo repo**. The published CLI can use the shop’s existing code and tests to help you add express shipping.

```sh
npx fourline new express "Add express shipping for a flat 900 cents. Keep standard rates unchanged and test both options." --provider manual --include shipping.mjs --include shipping.test.mjs
npx fourline run express
```

Open the `prompt.md` file at the path Fourline prints. Review it before pasting its contents into ChatGPT. Save only the response as `reply.txt` in the demo repository.

```sh
npx fourline respond express reply.txt
```

Follow the [manual workflow](docs/providers.md#manual-chatgpt-claude-or-another-assistant) for each new prompt. Check that express delivery costs $9 even when standard delivery is free. Fourline keeps the changes on a separate branch.

### Repair a failed CI run

This example requires the [source build](#install-the-optional-runner). In an initialized project, check out the failed revision and save a redacted log as `../failed-step.txt`. Replace `src/orders.ts` with a tracked file relevant to the failure.

```sh
fourline ci fix-orders --log ../failed-step.txt --include src/orders.ts --provider manual
fourline show fix-orders
```

Check the suggested cause against the source before running `fourline run fix-orders`. The [CI repair workflow](docs/runner-controls.md#turn-failed-ci-into-a-repair-job) creates a new job and asks for fresh approvals. It never pushes to the failed branch.

[12 skills](docs/skills.md) · [Install the CLI](#install-the-optional-runner) · [Dashboard](#explore-the-dashboard) · [Releases](https://github.com/mahmoudAli-lab/Fourline/releases) · [Security](SECURITY.md) · [MIT](LICENSE)

## Start with one skill

**No runner required.** Pick one installation method. Use a project you trust. Your project still needs its usual tools to build and run tests.

### Install in a project with the skills CLI

In your application's root, run the following command and choose the agents and skills you want. This installer uses Node.js.

```sh
npx skills@latest add mahmoudAli-lab/Fourline
```

Choose `fourline` for the complete guided workflow. Invoke `/fourline` in Claude Code or `$fourline` in Codex. For a local checkout, replace `mahmoudAli-lab/Fourline` with the absolute path to the Fourline folder.

### Use the Claude Code plugin

Run these commands in a terminal with Claude Code installed. The plugin includes all 12 skills.

```sh
claude plugin marketplace add mahmoudAli-lab/Fourline
claude plugin install fourline@fourline-tools
```

Inside Claude Code you can also use `/plugin install fourline --marketplace mahmoudAli-lab/Fourline`. Plugin commands use a namespace, so start with `/fourline:fourline`.

### Copy the folder or use chat

Download the source. Copy [skills/fourline/](skills/fourline/) to `.claude/skills/fourline/` for Claude Code or `.agents/skills/fourline/` for Codex. Preserve the `SKILL.md` filename. This route needs no installer. In ChatGPT or another chat, attach [SKILL.md](skills/fourline/SKILL.md) with a redacted brief and request guided mode. Only share code you are allowed to share.

## First task

Try this in a test project using the assistant of your choice.

> Use Fourline in guided mode. Give free standard shipping at exactly 5,000 cents. Keep the 450-cent fee below that and free shipping above it. Add a regression test. Start with the story and stop for my approval.

Expect three examples at 4,999, 5,000 and 5,001 cents. The assistant should wait before planning. Inspect each subsequent decision before agreeing. [Walk through all four decisions](docs/skills.md#try-it-in-a-project).

| Decision | Inspect before continuing |
| --- | --- |
| 1 · Story | Observable criteria, exclusions and uncertainties |
| 2 · Plan | Proposed files, test cases, risks and commands |
| 3 · Checks | Actual patch and every command that would execute project code |
| 4 · Commit | Passing evidence, review findings and departures from the plan |

## Choose how work runs

| | Guided mode · default | Runner mode · optional |
| --- | --- | --- |
| Requirements | Assistant and project tools | Node.js 22.14+, Git 2.31+ and project tools |
| State | Conversation and handoff | Saved jobs in the Git common directory |
| Approvals | Assistant follows instructions | CLI validates transitions and the reviewed Git tree |
| Changes | Current workspace or proposed patch in chat | Separate worktree per job |
| Checks and repairs | Assistant requests permission and reports evidence | Configured commands and bounded repair rounds |
| Dashboard | No background tracking | Local HTML snapshots, optional private notes |

Use guided mode for direct collaboration. Its pauses depend on the assistant and host permissions. Use the runner for repeatable workflows, provider routing or parallel jobs. Guided conversations do not automatically become runner jobs. Fourline never requires a runtime dependency in your application.

## Explore the dashboard

The optional runner includes an offline dashboard with a searchable queue, check history, review notes and light and dark themes. Use Node.js 22.14 or newer and Git 2.31 or newer to try six fictional jobs. No API key, account or running server is required.

```sh
git clone https://github.com/mahmoudAli-lab/Fourline.git
cd Fourline
npm ci
npm run board
```

Choose **Needs input**, then select **Prevent duplicate orders on retry**. Open **Brief** to compare the plan with the reviewer’s findings. **Activity** shows the failed check and repair. **Files** lists the affected paths. Use the moon button to switch to dark mode.

| To see your own jobs | Run from your application after installing Fourline |
| --- | --- |
| Status, check history, files and next steps | `fourline board --open` |
| The same view with private story, plan and review notes | `fourline board --details --open` |

The dashboard is a read-only HTML snapshot. Run the command again to refresh it. Review the current job before using a copied command. Approvals happen in the terminal.

## Try a real Git workflow offline

If you cloned the repository, run the demo from the Fourline folder after `npm ci`. You can also use the [one-line npm command](#run-the-demo).

```sh
npm run demo
```

1. **Story** defines a 450-cent fee below 5,000 cents and free shipping from 5,000 cents onward.
2. **Plan** selects the shipping function and tests for 4,999, 5,000 and 5,001 cents.
3. **Checks** catch a 450-cent charge at exactly 5,000. The repair changes `>` to `>=`. The repaired patch needs a fresh approval. All three tests then pass.
4. **Commit** records the reviewed tree on `fourline/free-shipping`. The original checkout stays on `main`.

Open **Dashboard** and choose **Activity** to follow the decisions. Under **Overview**, compare both attempts. The **Artifacts** directory holds `job.json`, `checks-1.log`, `checks-2.log` and `changes.patch`. In your own projects, treat these as private. They may contain code or command output.

## Install the optional runner

Use Node.js 22.14 or newer and Git 2.31 or newer. The CLI has no runtime npm dependencies. Install the published version to use `fourline` across projects.

```sh
npm install --global --ignore-scripts fourline@0.4.0
fourline --version
fourline demo
fourline board --sample --open
```

If public npm is unavailable, install the same CLI from the [GitHub release](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.4.0). This download needs no GitHub login.

**On Windows**, [verify the GitHub archive in PowerShell](docs/quickstart.md#verify-the-cli-download-in-powershell) against `SHA256SUMS.txt` from the same release. Stop if the filename is missing or the digest differs. Install the verified local file as shown in the guide.

For a direct install from GitHub, use the release URL.

```sh
npm install --global --ignore-scripts https://github.com/mahmoudAli-lab/Fourline/releases/download/v0.4.0/mahmoudali-lab-fourline-0.4.0.tgz
```

**GitHub Packages** is an alternative for teams using its npm registry. GitHub requires authentication even for public npm packages. Use a classic personal access token with `read:packages` at the password prompt. Keep tokens out of commands and repository files.

```sh
npm login --scope=@mahmoudali-lab --auth-type=legacy --registry=https://npm.pkg.github.com
npm install --global --ignore-scripts @mahmoudali-lab/fourline@0.4.0
```

**Build from source** in a Fourline checkout to try unreleased changes.

```sh
npm ci
npm pack
npm install --global ./mahmoudali-lab-fourline-0.4.0.tgz --ignore-scripts
fourline --version
```

For a local installation without global changes, use `node /path/to/Fourline/dist/cli.js` in place of `fourline`. You can copy the generated npm archive to another machine and install it offline. [Setup and migration notes](docs/quickstart.md#3-choose-how-to-run-fourline) cover existing jobs and Windows.

In the existing application repository, choose your provider and verify the checks. The following example assumes a .NET solution and an authenticated Codex CLI.

```sh
cd /path/to/application
fourline init --profile dotnet --provider codex --skills
fourline doctor
fourline new dates "Reject invalid date ranges and add boundary tests"
fourline run dates
```

Review `.fourline/config.json` and `.fourline/context.md` before the first job. A job starts from committed `HEAD`. Your uncommitted application changes stay in your original checkout. For a normal ChatGPT conversation choose `manual`, select the relevant files with `--include`, and use [the manual workflow](docs/providers.md#manual-chatgpt-claude-or-another-assistant).

## How the runner processes a job

```mermaid
flowchart LR
  A[Task or issue] --> B[Inspect and write story]
  B --> C{Approve story}
  C --> D[Technical plan]
  D --> E{Approve plan}
  E --> F[Propose code and tests]
  F --> G{Approve diff}
  G --> H[Project checks]
  H -->|Pass| I[Review by risk]
  H -->|Fail| J[Bounded repair]
  I -->|Changes| J
  J --> G
  I -->|Pass| K{Approve commit}
  K --> L[Local branch]
  L -->|Explicit pr command| M[Draft PR]
```

| Decision | What to inspect | How to continue |
| --- | --- | --- |
| Story | User outcome and acceptance criteria | `fourline approve dates story` |
| Plan | Files, interfaces, tests and risks | `fourline approve dates plan` |
| Checks | Full patch and configured commands | `fourline approve dates checks` |
| Commit | Test results, reviews and PR summary | `fourline approve dates commit` |

Approving advances the job to its next stop. A repair needs a fresh review of its changes. To request a revision, use `fourline feedback dates "Allow identical start and end dates"`. You can stop after a local commit. The optional `fourline pr dates` pushes to GitHub and opens a draft. Fourline never merges or deploys.

## Choose a runner provider

| Provider | Best fit | Source access |
| --- | --- | --- |
| `manual` | ChatGPT, Claude web or an IDE assistant | Operator shares the generated prompt |
| `codex` | Codex CLI with local authentication | Read-only CLI session in the job worktree |
| `claude` | Claude Code with local authentication | Read, Glob and Grep tools |
| `openai`, `anthropic` | Direct API calls | Included files and staged diff |
| `command` | Your own CLI, gateway or [Ollama example](examples/command_adapter.mjs) | Trusted process running in the worktree |

You can build with Claude Code and review with Codex in one job.

```sh
fourline new invoices "Prevent duplicate reminder emails on retry" --provider claude --reviewer codex
fourline run invoices
fourline status
fourline board --open
```

### Approval safeguards in the source build

These features are available in this checkout. The published v0.4.0 package predates them.

**Require another model to review the code.** To build with Claude Code and require Codex review, start a new job with both CLIs authenticated.

```sh
fourline new reminders "Prevent duplicate reminder emails on retry" --provider claude --reviewer codex --independent-review
fourline run reminders
```

Fourline checks that the reviewer comes from another model family. For two models on the same direct API, see [independent review](docs/providers.md#require-an-independent-reviewer). The existing manual workflow remains available.

**Catch changes to a GitHub issue.** For imported jobs, the CLI checks the title and body before accepting approvals and publishing. If they change, use `fourline show gh-42` to locate the private diff. After reading it, use `fourline refresh gh-42` to start a new revision with fresh approvals. The previous branch and edits stay intact. See [issue recovery](docs/operations.md#when-a-github-issue-changes).

### Check isolation, usage and CI repairs in the source build

Run `npm ci` in this checkout and use the built CLI. The stable v0.4.0 download predates these controls. See [setup, examples and limits](docs/runner-controls.md).

| Task | How to start |
| --- | --- |
| Keep project checks off the host | Select Docker in the version 2 configuration. Run `fourline doctor` to verify the local image. |
| See which roles consume tokens | Run `fourline usage` for the project or `fourline usage dates --json` for one job. The dashboard separates reported and estimated cost. |
| Investigate CI | Run `fourline ci fix-tests --run 123456789 --include src/orders.ts` on the failed revision, or pass `--log ../failure.txt`. Inspect the brief before `fourline run fix-tests`. |

A repair gets its own worktree. You still approve the story, plan, checks and local commit. A budget stops the next automatic call after the limit is reached. A single call can exceed that limit.

## Repository map

```text
skills/               Guided workflow and eleven standalone specialists
.claude-plugin/       Plugin manifest and marketplace catalog
src/
  cli.ts              Command parser and operator prompts
  project.ts          Setup, configuration and saved jobs
  engine.ts           Decisions, retries and resumable workflow
  providers.ts        Shared prompt and response protocol
  workspace.ts        Worktrees, path policy and literal edits
  checks.ts           Checks, logs and PR summaries
  isolation.ts        Docker check sessions and staging
  usage.ts            Provider usage reports, pricing and budgets
  ci.ts               Failure analysis and linked repair jobs
  github.ts           Issue import, revisions and draft pull requests
  issues.ts           Live issue checks and private comparisons
  review.ts           Reviewer separation and review evidence
  dashboard.ts        Private HTML snapshots
assets/roles/         Ten focused role prompts
examples/             .NET + React, FastAPI, Ollama and a sample brief
docs/                 Setup, architecture, providers and recovery
spec/                 Offline tests with real temporary Git repositories
package.json          npm command, build and test scripts
.github/              CI, issue and pull request templates
```

## Before using it with private code

**What you can verify today.** The CLI records approval times, Git tree IDs, commands and exit codes locally. It checks the reviewed tree again before committing. Local files can be edited, and the CLI does not authenticate the human approver. For formal sign-off, retain your team's protected pull request reviews and CI records. See the [roadmap](ROADMAP.md) for what remains.

In guided mode, the host controls permissions and data sharing. Skill instructions cannot enforce approvals or isolate untrusted code. Review proposed edits, commands and host settings.

Default host checks run project code with your account’s permissions. Docker mode isolates check commands only. A Git worktree separates files and branches. It does not sandbox commands or isolate secrets. Use trusted repositories, review every command and diff, and isolate sensitive work in a disposable development environment. The [security guide](SECURITY.md) explains what each provider sees and where data is stored.

## Origins and contributions

![Fourline logo and robotic assembly line](assets/fourline-banner.webp)

The structure draws on Qudrat Ullah’s [freeCodeCamp article](https://www.freecodecamp.org/news/how-to-build-software-factory-with-claude-code/) and ZazenCodes’ [Build a Better Software Factory with Claude Code](https://www.youtube.com/watch?v=RiaTyJ2POVo). The [ZazenCodes skills collection](https://github.com/zazencodes/skills) informed the [decision records and review handoffs](docs/skills.md). Fourline implements its own runner, provider protocol, prompts and dashboard. See [the design notes](docs/architecture.md#design-sources) for the decisions behind it.

[Ask a question](https://github.com/mahmoudAli-lab/Fourline/discussions) · [Good first issues](https://github.com/mahmoudAli-lab/Fourline/contribute) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

Distributed under the [MIT license](LICENSE).
