![Fourline — AI software factory](assets/fourline-banner.webp)

# Fourline

**Turn one task into a tested Git branch with a reviewable history.**

Fourline is an open-source command-line software factory. Bring a brief or a GitHub issue. Choose a provider for each role. Review the story and plan, inspect a proposed diff, run your project’s checks, and decide whether to create a commit and open a draft pull request.

Python 3.10+ · Git 2.31+ · MIT · No third-party runtime dependencies

## Try it in under a minute

From a source checkout, run the following commands. On Windows you can use `py -3` in place of `python`. On macOS or Linux you may need `python3`.

```sh
python -m fourline demo
```

The offline demo builds a disposable Git repository. A test catches an incorrect shipping charge at the exact free-shipping threshold. A scripted repair updates the comparison, three tests pass, and a local branch records the result. The demo prints the paths to the patch, both check logs and a standalone HTML dashboard. Only the demo simulates model calls and approvals.

**[Follow the setup guide](docs/quickstart.md)** · [Providers](docs/providers.md) · [Architecture](docs/architecture.md) · [Command reference](docs/operations.md) · [Security](SECURITY.md)

## Take it into another repository

Install once in your preferred Python environment from the Fourline source folder.

```sh
python -m pip install .
fourline --version
```

Alternatively run `python scripts/build.py` and carry `dist/fourline.pyz` to any machine with Python and Git. Use `python /path/to/fourline.pyz` wherever this guide says `fourline`. This option needs no package download.

In the existing application repository, choose your provider and verify the checks. The following example assumes a .NET solution and an authenticated Codex CLI.

```sh
cd /path/to/application
fourline init --profile dotnet --provider codex --skills
fourline doctor
fourline new dates "Reject invalid date ranges and add boundary tests"
fourline run dates
```

Review `.fourline/config.json` and `.fourline/context.md` before the first job. A job starts from committed `HEAD`. Your uncommitted application changes stay in your original checkout. For a normal ChatGPT conversation choose `manual`, select the relevant files with `--include`, and use [the manual workflow](docs/providers.md#manual-chatgpt-claude-or-another-assistant).

## How a job moves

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

## Choose a provider

| Provider | Best fit | Source access |
| --- | --- | --- |
| `manual` | ChatGPT, Claude web or an IDE assistant | Operator shares the generated prompt |
| `codex` | Codex CLI with local authentication | Read-only CLI session in the job worktree |
| `claude` | Claude Code with local authentication | Read, Glob and Grep tools |
| `openai`, `anthropic` | Direct API calls | Included files and staged diff |
| `command` | Your own CLI, gateway or [Ollama example](examples/command_adapter.py) | Trusted process running in the worktree |

You can build with Claude Code and review with Codex in one job.

```sh
fourline new invoices "Prevent duplicate reminder emails on retry" --provider claude --reviewer codex
fourline run invoices
fourline status
fourline board --open
```

## Repository map

```text
fourline/
  cli.py              Command parser and operator prompts
  project.py          Setup, configuration and saved jobs
  engine.py           Decisions, retries and resumable workflow
  providers.py        Shared prompt and response protocol
  workspace.py        Worktrees, path policy and literal edits
  checks.py           Checks, logs and PR summaries
  github.py           Issue import and draft pull requests
  dashboard.py        Private HTML snapshots
  assets/roles/       Ten focused role prompts
examples/             .NET + React, FastAPI, Ollama and a sample brief
docs/                 Setup, architecture, providers and recovery
tests/                Offline tests with real temporary Git repositories
scripts/build.py      Portable executable builder
.github/              CI, issue and pull request templates
```

## Before using it with private code

Checks run project code with your account’s permissions. A Git worktree separates files and branches. It does not sandbox commands or isolate secrets. Use trusted repositories, review every command and diff, and isolate sensitive work in a disposable development environment. The [security guide](SECURITY.md) explains what each provider sees and where data is stored.

## Origins and contributions

The structure draws on Qudrat Ullah’s [freeCodeCamp article](https://www.freecodecamp.org/news/how-to-build-software-factory-with-claude-code/) and ZazenCodes’ [Build a Better Software Factory with Claude Code](https://www.youtube.com/watch?v=RiaTyJ2POVo). Fourline implements its own runner, provider protocol, prompts and dashboard. See [the design notes](docs/architecture.md#design-sources) for the decisions behind it.

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md). Distributed under the [MIT license](LICENSE).
