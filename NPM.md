# Fourline

**Fourline is an AI software factory for Claude Code, Codex and ChatGPT.** Plan, build, test, repair and review changes with 12 skills and an optional TypeScript CLI.

Start with a bug report or feature request. In supervised mode, the default, you approve the story and plan, review the patch before checks run and decide whether to commit. If a repair changes the patch, you review it again.

![Fourline AI software factory in 30 seconds. Follow a feature request through planning, code, a failed test, repair, review and a local commit. The dashboard shows both test runs.](https://raw.githubusercontent.com/mahmoudAli-lab/Fourline/v0.7.0/assets/fourline-demo.gif)

## Try it in a temporary repository

Use Node.js 22.14 or newer and Git 2.31 or newer.

```sh
npx fourline demo
```

Watch Fourline add a token budget check to a sample AI agent. The first patch blocks a request that fits exactly. A failing test catches the mistake, and Fourline repairs the code and runs the tests again. Open the printed **Dashboard** link to compare both attempts. The demo uses real Git and Node tests with scripted model responses and approvals. It requires no API key and makes no push.

## Try the same task with ChatGPT

In the folder printed next to **Demo repo**, run these commands to start a new job on the original code.

```sh
npx fourline factory "Add a token budget check to canRun. With 1,000 tokens left, allow 999 and 1,000 but block 1,001. Add tests." --id budget-chat --provider manual --include agent.mjs --include agent.test.mjs
```

Review the generated `prompt.md` before sharing it with ChatGPT. Save just the answer to `reply.txt`, then run `npx fourline respond budget-chat reply.txt`. Repeat at each new prompt and review each decision.

## Preview a change or manage live jobs

In a Git repository with a commit, preview a change without creating a branch. The default preview uses no API key.

```sh
npx fourline factory "Keep filters when returning to search results" --mode plan-only
```

Run `npx fourline board --live --open` in an initialized project to follow progress, approve supervised jobs or request changes. Keep the link private. See [live controls](https://github.com/mahmoudAli-lab/Fourline/blob/v0.7.0/docs/live.md) and [browser reviews](https://github.com/mahmoudAli-lab/Fourline/blob/v0.7.0/docs/visual.md).

## Try your own change

Run in a trusted Git project with a commit. Review any existing project configuration first.

```sh
npx fourline init --profile node --provider manual
npx fourline doctor
npx fourline factory "Reject end dates earlier than start dates. Allow equal dates. Add tests." --id dates --mode supervised
```

In manual mode, share only the requested, reviewed context with your assistant. Save its response and follow the printed instructions. Use `npx fourline show dates` to inspect the job or `npx fourline factory --resume dates` to continue. Checks execute project code with your account's permissions. Worktrees separate files. The local records are editable and do not authenticate the approver.

## Start from a GitHub issue

With GitHub CLI access to a trusted, initialized repository, replace 42 with an open issue number.

```sh
npx fourline factory --issue 42 --mode supervised --auto-pr
```

Approve the story, plan, checks and commit individually. Each changed patch needs a fresh checks decision. Automated reviewers can work in parallel, including separate UI, UX and accessibility reviews for interface changes. With `--auto-pr`, commit approval pushes the branch and opens a draft. Omit the flag to keep the commit local. Review the [delivery rules](https://github.com/mahmoudAli-lab/Fourline/blob/v0.7.0/docs/operations.md#automatic-github-delivery) before enabling automatic merging.

For unattended work, [authorize one low-risk issue](https://github.com/mahmoudAli-lab/Fourline/blob/v0.7.0/docs/autonomy.md) with an exact file list, isolated Docker checks and a spending limit. Autonomous delivery stops at a draft PR.

[Setup](https://github.com/mahmoudAli-lab/Fourline/blob/v0.7.0/docs/quickstart.md) · [Claude Code, Codex and other providers](https://github.com/mahmoudAli-lab/Fourline/blob/v0.7.0/docs/providers.md) · [12 skills](https://github.com/mahmoudAli-lab/Fourline/blob/v0.7.0/docs/skills.md) · [Help](https://github.com/mahmoudAli-lab/Fourline/discussions) · [MIT](https://github.com/mahmoudAli-lab/Fourline/blob/v0.7.0/LICENSE)
