# Fourline

**Fourline is an AI software factory for Claude Code, Codex and ChatGPT.** Plan, build, test, repair and review changes with 12 skills and an optional TypeScript CLI.

Start with a bug report or feature request. You approve the story and plan, review the patch before checks run and decide whether to commit. If a repair changes the patch, you review it again.

![Fourline AI software factory in 30 seconds. Follow a feature request through planning, code, a failed test, repair, review and a local commit. The dashboard shows both test runs.](https://raw.githubusercontent.com/mahmoudAli-lab/Fourline/v0.5.0/assets/fourline-demo.gif)

## Try it in a temporary repository

Use Node.js 22.14 or newer and Git 2.31 or newer.

```sh
npx fourline demo
```

Watch Fourline add a token budget check to a sample AI agent. The first patch blocks a request that fits exactly. A failing test catches the mistake, and Fourline repairs the code and runs the tests again. Open the printed **Dashboard** link to compare both attempts. The demo uses real Git and Node tests with scripted model responses and approvals. It requires no API key and makes no push.

## Try the same task with ChatGPT

In the folder printed next to **Demo repo**, run these commands to start a new job on the original code.

```sh
npx fourline new budget-chat "Add a token budget check to canRun. With 1,000 tokens left, allow 999 and 1,000 but block 1,001. Add tests." --provider manual --include agent.mjs --include agent.test.mjs
npx fourline run budget-chat
```

Review the generated `prompt.md` before sharing it with ChatGPT. Save just the answer to `reply.txt`, then run `npx fourline respond budget-chat reply.txt`. Repeat at each new prompt and review each decision.

## Try your own change

Run in a trusted Git project with a commit. Review any existing project configuration first.

```sh
npx fourline init --profile node --provider manual
npx fourline doctor
npx fourline new dates "Reject end dates earlier than start dates. Allow equal dates. Add tests."
npx fourline run dates
```

In manual mode, share only the requested, reviewed context with your assistant. Save its response and follow the printed instructions. Use `npx fourline show dates` to resume. Checks execute project code with your account's permissions. Worktrees separate files. The local records are editable and do not authenticate the approver.

[Setup](https://github.com/mahmoudAli-lab/Fourline/blob/v0.5.0/docs/quickstart.md) · [Claude Code, Codex and other providers](https://github.com/mahmoudAli-lab/Fourline/blob/v0.5.0/docs/providers.md) · [12 skills](https://github.com/mahmoudAli-lab/Fourline/blob/v0.5.0/docs/skills.md) · [Help](https://github.com/mahmoudAli-lab/Fourline/discussions) · [MIT](https://github.com/mahmoudAli-lab/Fourline/blob/v0.5.0/LICENSE)
