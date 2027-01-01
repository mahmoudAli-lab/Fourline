# Review jobs in a live dashboard

Open a terminal in a trusted, initialized Git project. With a Fourline build that includes live controls, run

```sh
fourline board --live --open
```

Omit `--open` to print the private link and open it yourself. To select a different project, use `fourline -C /path/to/project board --live`. Keep that terminal open. Stop the server with Ctrl+C once the active work has finished.

## Try it from a source checkout

Use Node.js 22.14 or newer and Git. From the Fourline checkout, install the development dependencies and build the CLI. The demo creates a temporary Git repository with a finished job. It needs no provider key.

```sh
npm ci
npm run build
node dist/cli.js demo
```

Copy the path printed beside **Demo repo** and substitute it below. This lets you inspect the demo without changing your project.

```sh
node dist/cli.js -C "/path/from/demo" board --live --open
```

For an interactive job, use your own initialized project with a configured provider. In one terminal run the dashboard against that project. In a second terminal start a supervised request from the same Fourline checkout. Substitute a real tracked path for `src/search.ts`.

```sh
node dist/cli.js -C "/path/to/project" board --live --open
```

```sh
node dist/cli.js -C "/path/to/project" factory "Keep filters when returning to search" --id filters --mode supervised --include src/search.ts
```

## Make a decision

The queue follows saved job changes, including work from another terminal. Select a job by title or ID. The header shows the execution mode, risk, round, branch and Git tree. Each button opens a confirmation dialog. Read the effects before you confirm. Provider calls can incur charges.

| Control | What to inspect | What happens when you confirm |
| --- | --- | --- |
| Approve story | Request and acceptance criteria | Fourline asks for an implementation plan. |
| Approve plan | Plan and scope | Fourline edits its isolated Git worktree. |
| Approve checks | Full patch, exact command arguments, host or Docker settings and any [visual evidence](visual.md) destinations | The configured checks run. A repair needs another check approval. |
| Approve commit | Current patch, results, review findings and delivery target | Fourline commits locally. A job created with `--auto-pr` also pushes and opens a draft. With `--auto-merge` it may also squash-merge after verification. |
| Give feedback | The decision or blocked change | Early feedback restarts intake. Feedback on a change starts a repair round. |
| Resume job | Saved state and settings | Fourline continues eligible interrupted work until the next stop. Already approved checks may run. |

Autonomous jobs are read-only here. Use the suggested CLI command for manual provider replies, budget pauses, issue changes and delivery recovery. Check `fourline show JOB_ID` before retrying interrupted work. Closing the browser does **not** cancel a submitted action. Reconnecting only reads the queue. If another tab acts or the patch changes, review the refreshed job before deciding again.

## Keep the session private

The dashboard listens only on 127.0.0.1 at a random port. The link contains a temporary secret in its fragment. The page removes that fragment and keeps the secret in tab session storage. Reopen the original terminal link in a new tab. Restarting the server creates a new link.

- Anyone with the link and local access can view private job data and operate supervised jobs as your account. Keep it out of screenshots, logs and chat. Avoid port forwarding and shared terminals.
- Treat provider output, issue text and patches as untrusted. Host checks can execute project code with your account permissions. Review all commands and remote delivery settings.
- Dashboard approvals use the same job lock and validation as the CLI. The history records `dashboard` as the approval source. This records how the action was taken, without verifying a person's identity.
- For a static, read-only snapshot use `fourline board` without `--live`. The offline options `--sample`, `--details` and `--output` apply only to snapshots.
