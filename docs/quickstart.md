# Optional Fourline runner setup

For the default workflow without Python, [install the Markdown skills](skills.md). The following steps are for enforced approvals, saved jobs and the dashboard.

Start with the offline demo, then use a small task from a trusted project. Fourline runs outside the application. Your .NET, React, Python or other application has no dependency on Fourline at runtime.

## 1. Check prerequisites

```sh
python --version
git --version
```

Use Python 3.10 or later and Git 2.31 or later. On Windows use `py -3` if `python` is unavailable. On macOS and Linux use `python3` where needed. Git needs a user name and email for real commits. The demo sets a local example identity in its own repository.

If you have the release ZIP, extract it and open a terminal in the folder containing `README.md`. To get a fresh checkout from GitHub, use Git.

```sh
git clone https://github.com/mahmoudAli-lab/Fourline.git
cd Fourline
```

## 2. Preview the dashboard and run the offline exercise

Run `python -m fourline board --sample --open` to explore six fictional jobs, then run the exercise below to create a real local branch.

```sh
python -m fourline demo
```

Expect a local `free-shipping` job at `committed` in round 2. The demo creates a fresh temporary directory on every run. It never uses an AI token. Open the printed dashboard URL in your browser. The two check attempts show the original failure and the successful repair.

Use the directory printed after **Demo repo** in the commands below.

```sh
git -C "/path/to/shop" status --short
git -C "/path/to/shop" diff main..fourline/free-shipping
```

The first command should print nothing. The second shows an inclusive comparison and a new test at exactly 5,000 cents. The main branch still has the old behavior, so you can also try the task with a real model.

## 3. Choose how to run Fourline

**Portable option** — from the Fourline directory, run the following commands. If your ZIP already includes `dist/fourline.pyz`, skip the build.

```sh
python scripts/build.py
python dist/fourline.pyz --help
```

Keep that file outside your application. Replace `fourline` below with `python /absolute/path/to/fourline.pyz`. For example, in PowerShell you can use `py -3 C:\Tools\fourline.pyz status`. The portable option works offline.

**Installed command** — from the Fourline source folder, use an active virtual environment or a dedicated environment for this CLI.

```sh
python -m pip install .
fourline --version
```

The package build may download setuptools. If the command is missing, activate the same environment or use the portable option. Use `python -m fourline` in an environment that has the package installed. You can also stay in the Fourline source folder and use `python -m fourline -C "/path/to/application" status`.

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
| Other stack or mixed monorepo | `custom` | Supply your own checks before running a job |

Without a profile, auto-detection looks at root-level manifests. Mixed or unknown stacks require explicit checks. Running init again preserves your existing files. Edit the configuration to change defaults.

- **`.fourline/config.json`** defines providers, check commands, file restrictions, timeout and repair budget. Replace defaults with the actual commands used in CI. Use test commands that exit after one run.
- **`.fourline/context.md`** records architectural boundaries, product rules and an example to follow. Omit customer details and secrets.
- **`--skills`** installs [twelve optional skills](skills.md) under `.claude/skills/` and `.agents/skills/` for operating the CLI, drafting decisions and handing over a job. Existing files are preserved. No hook or background process is installed.

For a team, review and commit the configuration and any optional skills like other project tooling. Fourline snapshots the current configuration when creating a job, even if those files are uncommitted. Application source always comes from the current commit.

### Example for .NET and React

Use [dotnet-react.json](../examples/dotnet-react.json) as the content of `.fourline/config.json`. Replace `Shop.sln`, `web` and `test:ci` with the real solution, client directory and noninteractive test script. It uses Codex for development and Claude Code for review. Set `roleProviders` to `{}` if you use only Codex. The example protects existing tests, so new regression cases may need a new test file.

### Example for FastAPI

Use [fastapi.json](../examples/fastapi.json). Run the portable file with your application’s virtual environment active and its Python interpreter. The `{python}` placeholder resolves to that exact interpreter. Install pytest, Ruff and the application’s dependencies there. Each worktree starts without an untracked `.venv` or `.env`. Ensure imports and tests use the worktree source.

## 5. Verify the tools and create one small job

Configure [your provider](providers.md). For example, if you chose Codex, run `codex login` and verify `codex login status`. For Claude Code, complete its normal sign-in before the first job. Run your chosen project checks once on the base version to establish a working baseline.

```sh
fourline doctor
fourline new dates "Reject end dates earlier than start dates. Allow equal dates. Add tests."
fourline run dates
```

For the shipping demo project, use this self-contained alternative in the printed demo repository. The demo repository defaults to manual responses. Swap `manual` for `codex` or `claude` to try an authenticated CLI.

```sh
fourline new boundary "Give free standard shipping at 5000 cents or more. Preserve the 450-cent fee below that and add a boundary test." --provider manual --include shipping.py --include test_shipping.py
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
