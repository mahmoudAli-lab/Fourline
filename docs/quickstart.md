# Optional Fourline runner setup

For the default workflow without the CLI, [install the Markdown skills](skills.md). The following steps are for enforced approvals, saved jobs and the dashboard.

Start with the offline demo, then use a small task from a trusted project. Fourline runs outside the application. Your .NET, React, Python or other application has no dependency on Fourline at runtime.

## 1. Check prerequisites

```sh
node --version
npm --version
git --version
```

Use Node.js 22.14 or later with npm and Git 2.31 or later. Git needs a user name and email for real commits. The demo sets a local example identity in its own repository.

If you have the release ZIP, extract it and open a terminal in the folder containing `README.md`. To get a fresh checkout from GitHub, use Git.

```sh
git clone https://github.com/mahmoudAli-lab/Fourline.git
cd Fourline
npm ci
```

Run `npm ci` in the extracted folder too if you used a ZIP. It installs the pinned build tools and compiles the CLI into `dist/`. The runner itself uses Node built-ins.

## 2. Preview the dashboard and run the offline exercise

Run `npm run board` to explore six fictional jobs, then run the exercise below to create a real local branch.

```sh
npm run demo
```

Expect a local `token-budget` job at `committed` in round 2. The demo creates a fresh temporary directory on every run. It never uses an AI token. Open the printed dashboard URL in your browser. The two check attempts show the original failure and the successful repair.

Use the directory printed after **Demo repo** in the commands below.

```sh
git -C "/path/to/agent" status --short
git -C "/path/to/agent" diff main..fourline/token-budget
```

The first command should print nothing. The second shows the new `requested <= remaining` check and tests for an exact fit and an overrun. The original branch still accepts all requests, so you can also try the task with a real model.

### Reopen a demo from a path with spaces

**Create the demo once.** From the Fourline checkout, run this in Bash or PowerShell. Fourline creates `demo agent` next to the checkout. Keep the quotes around the path and choose a location outside any Git repository or symlinked folder.

```sh
node dist/cli.js demo --dir "../demo agent"
```

If the folder already exists, leave it intact. If it contains your demo, skip creation and reopen it below. For a fresh run, replace `demo agent` with an unused name such as `demo agent 2` in both steps.

**Reopen it later.** In a new terminal, return to the Fourline checkout. Use `--project` (or `-C`) to select the saved repository. For a previous temporary demo, set `agent` to the path printed after **Demo repo** while that folder still exists.

**Bash**

```bash
agent="../demo agent"
node dist/cli.js --project "$agent" board --open
node dist/cli.js --project "$agent" show token-budget
```

**PowerShell**

```powershell
$agent = Join-Path '..' 'demo agent'
node dist/cli.js --project "$agent" board --open
node dist/cli.js --project "$agent" show token-budget
```

If the browser stays closed, open the URL printed by `board`. In **Overview → Check history**, attempt 1 failed and attempt 2 passed. The `show` command should report `token-budget` as `committed` in round 2 with the same commit ID as the original run.

## 3. Choose how to run Fourline

**Install the command** from your built checkout. This builds a portable npm archive and installs it at your npm global prefix.

```sh
npm pack
npm install --global ./mahmoudali-lab-fourline-0.7.0.tgz --ignore-scripts
fourline --version
```

Expect `0.7.0`. Use the filename printed by `npm pack` for later versions. The archive includes the compiled CLI, role instructions, all 12 skills and dashboard assets. You can install it with `--offline` on another machine with Node and npm.

**Run from the checkout** if you prefer to avoid a global install. Replace `fourline` with `node /absolute/path/to/Fourline/dist/cli.js`. For example, in PowerShell run `node "C:/Tools/Fourline/dist/cli.js" -C "C:/Work/Shop" status`.

### Verify the CLI download in PowerShell

For a prebuilt CLI, download [the archive](https://github.com/mahmoudAli-lab/Fourline/releases/download/v0.7.0/mahmoudali-lab-fourline-0.7.0.tgz) and [SHA256SUMS.txt](https://github.com/mahmoudAli-lab/Fourline/releases/download/v0.7.0/SHA256SUMS.txt) from the same **v0.7.0** release. Save both in an empty folder and open PowerShell there. Run this block before installing.

```powershell
$file = 'mahmoudali-lab-fourline-0.7.0.tgz'
$hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
$sums = Get-Content -LiteralPath .\SHA256SUMS.txt -ErrorAction Stop
if ($sums -cnotcontains "$hash  $file") {
    throw "Stop. Missing filename or SHA-256 mismatch for $file."
}
"Verified $file"
```

Only after you see `Verified mahmoudali-lab-fourline-0.7.0.tgz`, install the checked file with `npm install --global --ignore-scripts ./mahmoudali-lab-fourline-0.7.0.tgz`. If the filename is missing, the digest differs or either file cannot be read, **stop and do not install**. Download both files again from the same release.

To try the failure case, copy both files to a separate test folder. Replace the archive there with a text file of the same name and rerun the block in that folder. It should stop with a mismatch and never print `Verified`.

### Upgrading from 0.3

Finish or stop any active runner process before switching versions. Use `fourline --version` and check `Get-Command fourline -All` in PowerShell or `type -a fourline` in Bash if an older command wins on PATH. The CLI retains version 1 configuration, job JSON, worktrees and existing skill copies. Avoid running two versions against the same project. Review `fourline status` and run `fourline run ID` to refresh any pending manual prompt before requesting a fresh reply. For existing jobs, review any stored check commands that depend on a specific interpreter.

## 4. Set up an existing Git project

Use a repository that has at least one commit. Start from the branch you want to target. For a new project, first commit the source and a working test command. Keep secrets and build outputs out of Git.

```sh
cd /path/to/application
git status --short
git branch --show-current
fourline init --profile dotnet --provider codex --skills
```

Select one of the following setups when initializing a new application.

| Project | Profile | Initial checks |
| --- | --- | --- |
| .NET solution | `dotnet` | `dotnet test` |
| Node / React with npm lockfile | `node` | `npm ci` and `npm test` |
| Python standard library | `python` | `python -m unittest discover -v` |
| FastAPI or pytest | `pytest` | `python -m pytest -q` |
| Go or Rust | `go` or `rust` | `go test ./...` or `cargo test` |
| [Blood walkthrough](blood.md) | `custom` | Add `blood check` and `blood test --engine vm` |
| Other stack or mixed monorepo | `custom` | Supply your own checks before running a job |

Without a profile, auto-detection looks at root-level manifests. Mixed or unknown stacks require explicit checks. Running init again preserves your existing files. Edit the configuration to change defaults.

- **`.fourline/config.json`** defines providers, check commands, file restrictions, timeout and repair budget. Replace defaults with the actual commands used in CI. Use test commands that exit after one run.
- **`.fourline/context.md`** records architectural boundaries, product rules and an example to follow. Omit customer details and secrets.
- **`--skills`** installs [twelve optional skills](skills.md) under `.claude/skills/` and `.agents/skills/` for operating the CLI, drafting decisions and handing over a job. Existing files are preserved. No hook or background process is installed.

For a team, review and commit the configuration and any optional skills like other project tooling. Fourline snapshots the current configuration when creating a job, even if those files are uncommitted. Application source always comes from the current commit.

### Example for .NET and React

Use [dotnet-react.json](../examples/dotnet-react.json) as the content of `.fourline/config.json`. Replace `Shop.sln`, `web` and `test:ci` with the real solution, client directory and noninteractive test script. It uses Codex for development and Claude Code for review. Set `roleProviders` to `{}` if you use only Codex. The example protects existing tests, so new regression cases may need a new test file.

### Example for FastAPI

Use [fastapi.json](../examples/fastapi.json). This profile is for applications that already use Python. The CLI itself only needs Node and Git. Activate the application environment on PATH. The `{python}` placeholder starts `python3` on Unix or `python` on Windows. Set an absolute executable path in project checks to pin a specific environment. Install pytest, Ruff and the application’s dependencies there. Each worktree starts without an untracked `.venv` or `.env`. Ensure imports and tests use the worktree source.

## 5. Verify the tools and create one small job

Configure [your provider](providers.md). For example, if you chose Codex, run `codex login` and verify `codex login status`. For Claude Code, complete its normal sign-in before the first job. Run your chosen project checks once on the base version to establish a working baseline.

```sh
fourline doctor
fourline new dates "Reject end dates earlier than start dates. Allow equal dates. Add tests."
fourline run dates
```

To try the same feature with your assistant, run these commands in the printed demo repository. The demo repository defaults to manual responses. Swap `manual` for `codex` or `claude` to try an authenticated CLI.

```sh
fourline new boundary "Add a token budget check to canRun. With 1,000 tokens left, allow 999 and 1,000 but block 1,001. Add tests." --provider manual --include agent.mjs --include agent.test.mjs
fourline run boundary
```

If the console shows `reply-intake` in status or gives a `prompt.md` path, follow [the manual steps](providers.md#manual-chatgpt-claude-or-another-assistant). Use your actual job ID in every command.

## 6. Review each checkpoint

Run one command at a time. Wait for the matching checkpoint. A command can call your model and incur usage charges. At a manual step, respond before continuing.

1. Read the story and acceptance criteria. If they match your intent, run `fourline approve dates story`.
2. Check the planned design, affected files and test cases. Continue with `fourline approve dates plan`.
3. Inspect the printed `changes.patch` and commands. You can also run `git -C "/printed/worktree" diff --cached`. When you trust the changes, run `fourline approve dates checks`. This executes the configured commands on your machine.
4. If checks or reviews request repairs, inspect the new diff and approve checks again. Use `fourline show dates` to find logs and instructions.
5. Read `pull-request.md` and the final diff. Run `fourline approve dates commit` to commit on `fourline/dates`. Your original branch remains unchanged.

Use `fourline feedback dates "Explain your correction here"` at a decision point. Fourline will ask for a revised story or a repair as appropriate. A model cannot approve its own proposed changes through the response protocol.

## 7. Inspect and deliver

```sh
fourline status
fourline board --open
git log -1 fourline/dates
```

The dashboard is a local snapshot. Use `fourline board --details --open` for a separate, private version with story, plan and review notes for all jobs. Run the board command again to refresh it. For local adoption, review the commit and use your usual Git workflow. To open a GitHub draft PR, verify your application’s `origin`, the base branch, the proposed diff and the generated PR text first.

```sh
git remote -v
gh auth status
fourline pr dates
```

The last command pushes the approved local commit and opens a draft pull request in the application repository. Merge, production rollout and rollback remain with your team.

See [operations and troubleshooting](operations.md) for issue imports, parallel jobs, resuming after an error and cleanup.
