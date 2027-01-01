# Operating Fourline

Run commands inside the application checkout. Use `fourline -C /path/to/repo COMMAND` to target another project. File arguments such as `--file` and the response file are relative to the shell’s current directory. Paths after `--include` are relative to the target repository root and use forward slashes.

## Command reference

| Command | Effect |
| --- | --- |
| `fourline demo` | Run the isolated offline exercise. Use `--dir` to select a new folder outside any existing Git repository. |
| `fourline init --profile auto --provider manual --skills` | Create missing configuration and optional assistant instructions. Preserve existing files. |
| `fourline doctor` | Verify a first commit, the configuration, check executables and presence of required API variables. No model calls or builds. |
| `fourline usage [ID] --json` | Report tokens, reported and estimated USD, missing measurements and limits. |
| `fourline budget ID --tokens 200000 --usd 5` | Set or raise limits for this job without starting another model call. |
| `fourline ci ID --run 123456789` | Analyze a failed workflow at the same revision. Use `--log FILE` for other CI services or `--from JOB` for a committed parent. |
| `fourline factory "task" --id ID` | Create or resume one supervised job and run it to the next stop. Also accepts a brief file or issue. |
| `fourline factory --resume ID --json` | Continue one existing job using its saved settings, including any pending delivery. Use `show` for read-only inspection. |
| `fourline factory "task" --mode plan-only` | Preview a change without creating a job. See [planning](planning.md). |
| `fourline authorize --issue 42 --allow src/counter.js --auto-pr` | Preview the permissions for one job. [Review the policy](autonomy.md) before confirming it. |
| `fourline factory --issue 42 --mode autonomous --auto-pr` | Run an already authorized issue to a draft or a stop. |
| `fourline refresh gh-42 --supervised` | Restart an uncommitted autonomous issue with fresh human approvals. |
| `fourline board --live --open` | Open the [live local dashboard](live.md) with supervised controls. |
| `fourline new ID "task"` | Snapshot local settings and create a worktree from the committed revision. Use `--file brief.md` instead of inline text. |
| `fourline sync --issue 42` | Import a single open GitHub issue as `gh-42`. |
| `fourline refresh gh-42` | Start a new revision for changed issue requirements. Preserve the old job. |
| `fourline run ID` | Continue from the current stage to the next human decision, manual reply or terminal state. |
| `fourline respond ID reply.txt` | Validate a manual response and continue. |
| `fourline use ID manual --role review` | Route a single role to another tool. Omit `--role` to reset all remaining provider routing. Run the job again to apply. |
| `fourline approve ID story` | Accept requirements and request the technical plan. |
| `fourline approve ID plan` | Allow proposed code and test edits in the separate checkout. |
| `fourline approve ID checks` | Run the approved project commands against the reviewed edits. |
| `fourline approve ID commit` | Record a local commit after passing checks and reviews. |
| `fourline feedback ID "correction"` | Clarify a request or explicitly request another revision. |
| `fourline recheck ID` | Return a blocked change to the checks approval after an environment fix. |
| `fourline show ID` | Show the pending decision and where to find artifacts. |
| `fourline status --json` | Print a summary suitable for automation. Omit `--json` for a compact table. |
| `fourline board --open` | Generate a local dashboard and open it. Use `--output report.html` to create a new export. |
| `fourline board --sample --open` | Preview six fictional jobs without a repository or credentials. |
| `fourline board --details --open` | Write a separate private dashboard with story, plan, implementation and review notes from all jobs. |
| `fourline pr ID` | Push the reviewed commit to the GitHub origin and open a draft PR. |

Job IDs use lowercase letters, digits and hyphens, up to 48 characters, starting with a letter or digit. Choose a new ID for a different source revision. An exit code of zero can mean a job is paused for input. Inspect its actual status before continuing an automated workflow.

See [runner controls](runner-controls.md) for the version 2 settings, spending limits, Docker prerequisites and CI repair examples.

## Choose how the factory runs

Supervised mode remains the default. The other modes and live controls are a source preview for v0.7.0. Build with `npm ci` in the Fourline checkout and use `node /path/to/Fourline/dist/cli.js` in place of `fourline` when trying them.

| Mode | Who decides | Result |
| --- | --- | --- |
| [Plan-only](planning.md) | You review a proposed plan before starting any work. | No saved job, edits, tests or Git writes. |
| [Supervised](#supervised-factory) | You approve the story, plan, checks and commit in the CLI or [live dashboard](live.md). | A local commit by default. Choose delivery when starting the job. |
| [Autonomous](autonomy.md) | You confirm the exact policy for one low-risk task in advance. | A local commit or an explicitly authorized issue draft. No merge. |

## Supervised factory

[Install the v0.6.0 CLI](../README.md#install-the-optional-runner) or use `npx fourline@0.6.0` in place of `fourline`. Use a trusted Git checkout with a first commit. Run `fourline init` once, review the project configuration and run `fourline doctor`. An automatic provider can make billable calls as soon as the job starts. With `manual`, Fourline writes a prompt and waits for [your reply](providers.md#manual-chatgpt-claude-or-another-assistant).

Choose **one** input. The command starts only the selected job.

| Start or continue | How Fourline identifies the job |
| --- | --- |
| `fourline factory "Keep search filters" --id filters` | A local name. A different task cannot reuse it. |
| `fourline factory --file brief.md --include src/search.ts` | Without `--id`, a short hash of the trimmed task text identifies a local job. Identical file and inline text share a job. Give a new ID to rerun the same task from a new base. |
| `fourline factory --issue 42 --mode supervised --auto-pr` | Open issue 42 from the GitHub origin. The first job is `gh-42`. After a refresh, follow the current ID, such as `gh-42-r2`. |
| `fourline factory --resume filters --json` | Use the exact saved ID and settings. Only the matching mode and `--json` are accepted as job options on resume. |

`supervised` is the default. Older jobs retain all four decisions. You can set `--provider`, `--reviewer`, `--independent-review`, `--review-model` and repeated `--include` paths when creating a job. Repeating the original command preserves the snapshot and any completed work. Conflicting options stop the run. Repeat the original delivery flag or use `--resume ID` after inspecting `fourline show ID`. Resuming can retry a pending push, draft or guarded merge.

For the issue example, inspect `fourline show gh-42` and follow the current prompt. Run each command below only when the corresponding decision is pending and you have reviewed it.

| Inspect | Approve |
| --- | --- |
| The story and acceptance criteria | `fourline approve gh-42 story` |
| The proposed implementation and test plan | `fourline approve gh-42 plan` |
| The exact patch and project commands, including each repaired patch | `fourline approve gh-42 checks` |
| The results, reviews, PR text and destination | `fourline approve gh-42 commit` |

Each approval advances the job. Running `factory` repeatedly never grants approval. If the issue changes, inspect `issue.diff` before using `fourline refresh gh-42`. The new revision starts with fresh approvals and local delivery. Use `fourline factory --issue 42` to continue it. See [issue changes](#when-a-github-issue-changes) and [delivery rules](#automatic-github-delivery).

### Reading the result

Add `--json` to write one status object to stdout. It reports `id`, `mode`, `issue`, `revision` (the full request digest), `base`, `branch`, `tree`, `round`, `stage`, `stopReason`, `approval`, `waiting`, `next`, `delivery`, `deliveryStatus`, `commit` and `pr`. The output omits task text, prompts, model replies and command logs. The PR URL and branch name can still identify a private project.

An exit code of zero includes normal stops such as `manual-response`, `approval-required`, `needs-info` and `waiting-for-ci`. Inspect the result before continuing. Treat `next` as a suggestion for a person. Never execute it automatically. Issue changes, budget pauses, blocked or declined work, delivery requiring human intervention and errors exit nonzero. Diagnostics go to stderr. Input and lookup failures before a job is selected can leave stdout empty.

## GitHub issue workflow

Use the GitHub CLI with access to the target repository. Configure Git credentials for the origin as well. If the origin uses HTTPS, `gh auth setup-git` can configure the GitHub CLI as a Git credential helper. Check which account and repository you will use.

```sh
gh auth status
git remote -v
git branch --show-current
fourline sync --label factory --limit 5
fourline status
```

Create the `factory` label in your own repository first and apply it only after triage. Import reads a bounded set of open issues and creates local jobs without changing GitHub. Repeat imports follow the latest revision. Routing flags apply when creating a job. Sync rejects an explicit independent review request that conflicts with a saved policy.

### When a GitHub issue changes

Every imported job keeps its original title and body. Fourline records their digest at import and approval. It checks the current issue on explicit sync, on each command that resumes work or accepts an approval, and before publication. A label sync covers only its returned issues. Use `fourline sync --issue 42` to check a closed or unlabelled issue. Local tasks created with `new` keep working offline.

| Observation | Result |
| --- | --- |
| Title or body differs | Fourline pauses and writes a private `issue.diff` beside `job.json`. Inspect the removed and added lines. |
| Issue closed or GitHub unavailable | The operation stops. Confirm that the issue is open and restore access before retrying. |
| Only comments or labels changed | Existing approvals remain valid. |
| The exact original requirements return | A successful check clears the warning. Work resumes at the saved step. |

Use `fourline show gh-42` to find the saved work and the diff. The dashboard and `status --json` show the last observed state. They make no network requests. After reviewing the new requirements, run the following from the intended base branch.

```sh
fourline refresh gh-42
fourline run gh-42-r2
```

Refresh reads the issue again and starts a separate job at the current committed `HEAD`. It keeps the original provider policy, check configuration and selected file paths. It copies no edits, approvals or test results. The old branch, worktree and history stay available for comparison. Only the new revision can continue. A second revision would be `gh-42-r3`. Use the ID printed by the CLI.

A changed issue cannot be refreshed while closed or after a draft has been published. Jobs imported by v0.4.0 compare the original trimmed request. A completed publication returns the saved URL. GitHub operations are separate requests. An edit during a push can leave a remote branch without a PR. Inspect the branch before retrying.

Review imported tasks and their source before running. For example, with issues 42 and 57 in the list, you can start both.

```sh
fourline run gh-42 gh-57 --jobs 2
fourline show gh-42
fourline board --open
```

Each gets a separate worktree. Approve each job individually. `fourline run --all --jobs 2` resumes all runnable jobs, including those unrelated to the most recent import. It can incur several simultaneous model calls. The concurrency limit is eight. Use unique ports, databases and output paths for jobs whose checks share external resources.

After reviewing an approved local commit and its PR text, `fourline pr gh-42` pushes that specific commit without force and asks GitHub to create a draft targeting the base branch captured at creation. The PR body links the issue. GitHub may close it when the PR merges. That explicit command only opens a draft. The runner never deploys or closes issues directly.

### Automatic GitHub delivery

Start from an up-to-date named branch with a GitHub origin, Git push access and a current authenticated GitHub CLI. Check `gh auth status`, `git remote -v`, the target branch, project checks and the provider first. Keep GitHub rules and required checks enabled.

| Option on `factory`, `new` or `sync` | What happens when you approve the commit |
| --- | --- |
| Neither | Commit locally. Run `fourline pr ID` separately to open a draft. |
| `--auto-pr` | Push the approved commit and open one draft PR. |
| `--auto-merge` | Open the draft, mark eligible work ready, wait for CI and attempt a squash merge. |

Use at most one delivery option per job. Project files, issue text and a later sync cannot enable or upgrade delivery. Refreshing an issue creates a local-only revision. In a repository already configured for a provider, you can import one issue and inspect the job.

```sh
fourline sync --issue 42 --auto-pr
fourline run gh-42
fourline show gh-42
```

Approve each checkpoint separately when satisfied. Before commit approval, inspect `pull-request.md` for confidential details, unintended mentions and issue links. Check the printed GitHub target. A failed push or PR creation can leave a local commit or remote branch. Inspect both, then resume with `fourline factory --resume gh-42` or `fourline run gh-42`. Automatic delivery reuses an existing branch at the exact approved commit and a single matching open draft. A different remote commit, a closed or retargeted PR, or multiple matches stop the retry.

**Merge policy.** High-risk work and sensitive paths, including project security patterns and common authentication, deployment, migration and dependency files, stay in draft. For eligible work, Fourline requires the same repository, branch names, head commit, unchanged base and current issue requirements. It requires a clean GitHub merge state, no outstanding review requirement and a nonempty set of successful check runs or commit statuses. Skipped, failed, unrecognized or potentially truncated results do not authorize a merge. The runner repeats the approved local commands on the committed tree, checks GitHub again and requests squash merge with the expected head SHA. GitHub enforces branch rules. No force push, administrative override or deployment is requested.

**Wait and recover.** The CLI polls pending checks every five seconds for up to the smaller of `timeoutSeconds` and ten minutes. It has no background service. If time runs out, inspect `fourline show ID` and use `fourline run ID` to resume. A job marked `needs-human` requires inspection on GitHub. Never assume a queued or unconfirmed merge succeeded. If the base changed, reconcile and review a new job on the current base. A terminal merge is reported only after GitHub confirms it. Use `fourline status --json` for the separate `delivery.status` and PR URL. The workflow stage remains `published` once the PR exists.

The adapter supports a single matching fetch and push URL on `github.com` using standard HTTPS or SSH syntax. Fork workflows, enterprise hostnames and detached base branches need your usual manual Git process. A failed PR creation can leave a pushed branch. Re-running the command checks for a matching open PR before trying to create another.

## Settings and limits

- `checks` is a nonempty array of argument arrays. By default commands start in the job worktree. [Docker mode](runner-controls.md) runs them in a temporary copy with networking disabled. No shell is requested. Avoid pipe operators, inline secrets and shell wrappers. Use a reviewed project script if the build needs several steps. A nonzero exit stops the sequence.
- `timeoutSeconds` is a per-process or request timeout between 1 and 7,200. It is not a full-job deadline. Provider CLIs and projects can spawn subprocesses. Cancel or isolate external resources separately.
- `maxRepairs` is an automatic retry limit from zero to five. An operator can explicitly request an additional revision.
- `protected` blocks edits matching the listed patterns. `protectExisting` protects matching paths that already existed in the base commit and permits new files. `securityGlobs` routes matching changes to the security reviewer. Patterns match the whole slash-separated path without case sensitivity. An asterisk can match slashes. Use `?` for a single character and `[a-z]` or `[!0-9]` for character sets.
- `shareFailureOutput` defaults to false. The repair role receives failed command arguments and exit codes. A private local log contains recent stdout and stderr. Enable the flag only if you can share up to 3,500 characters of failed command output with the repair provider.
- One role can propose up to 60 literal replacements across 24 files. Each resulting file must fit within 256,000 UTF-8 bytes. Total job diff is capped at 96,000 characters. These limits favor small tasks.
- Selected context is limited to 120,000 source characters and 16,000 characters of project rules. Prompts include up to 240 repo paths, role outputs and the current diff. Individual models may have smaller context limits. Split large tasks.
- The dashboard shows available durations and operator history. Some adapters additionally return tokens or cost. The default snapshot omits patch contents, raw responses and command logs. Private notes can contain sensitive model output.

## Recovery

| Symptom | Action |
| --- | --- |
| `needs-info` or `declined` | Read the intake summary. Clarify with `fourline feedback ID "..."`. |
| A model command failed or returned invalid JSON | Fix the login or response. Retry `fourline run ID`, or, if the review policy allows it, switch the current role to manual with `fourline use ID manual --role ROLE` and run again. |
| A manual answer used stale source | Read the latest prompt and supply a corrected literal replacement. If needed, create a new job with more files selected. |
| No tests found | Check the working directory and discovery options. The runner treats a zero-test result from Node’s standard test reporter or unittest as failure. Make your other test tools fail if they discover nothing. |
| Build cannot find dependencies | A fresh checkout contains tracked files only. Prepare dependencies in the application’s check commands or activate a trusted external environment. A configuration change needs a new job. |
| `blocked` after failures | Read the last log and findings. Use feedback for a repair. After fixing only the environment, use `fourline recheck ID` and approve checks again. |
| Git worktree drift | Inspect `git -C "/worktree" status --short` and both staged and unstaged diffs. Preserve work before restoring anything. If uncertain, start a new job with a new ID and compare manually. |
| Interrupted session | Inspect `fourline show ID` and the worktree. Resume with `fourline run ID` after confirming the state. A paid request may repeat. If a commit already exists, inspect it before taking further action. |

### Recover an interrupted job

The runner creates an exclusive file at `fourline/locks/ID.lock` inside the Git common directory. A killed process may leave it behind. Inspect the recorded PID, job and worktree. Only after confirming the owning process has stopped, remove that individual stale lock and run `fourline show ID`. Keep active locks in place.

## Cleanup

After a commit is preserved on its branch, inspect `git worktree list` and `git -C "/worktree" status --short`. When finished with a clean checkout, remove that checkout using `git worktree remove "/worktree"`. Keep it until any desired `fourline pr` operation finishes. This preserves the branch and local job history. Use normal Git review to retire merged branches. Remove private job data under the Git common directory only after deciding what to retain. Do not copy that folder into the public project.
