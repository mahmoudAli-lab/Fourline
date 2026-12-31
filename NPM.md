# Fourline

**Fourline is an AI software factory for Claude Code, Codex and ChatGPT.** Plan, build, test, repair and review changes with 12 skills and an optional TypeScript CLI.

Start with a bug report or feature request. You approve the story and plan, review the patch before checks run and decide whether to commit. If a repair changes the patch, you review it again.

## Try it in a temporary repository

Use Node.js 22.14 or newer and Git 2.31 or newer.

```sh
npx fourline demo
```

Open the printed **Dashboard** link. A shopper is charged 450 cents at the exact free-shipping threshold. The regression test fails, a scripted repair changes `>` to `>=`, and all three boundary tests pass. Compare the two attempts in the dashboard. The demo uses real Git and Node tests with scripted model responses and approvals. It requires no API key and makes no push.

## Try your own change

Run in a trusted Git project with a commit. Review any existing project configuration first.

```sh
npx fourline init --profile node --provider manual
npx fourline doctor
npx fourline new shipping "Fix free shipping at exactly 5,000 cents and test the boundary"
npx fourline run shipping
```

In manual mode, share only the requested, reviewed context with your assistant. Save its response and follow the printed instructions. Use `npx fourline show shipping` to resume. Checks execute project code with your account's permissions. Worktrees separate files. The local records are editable and do not authenticate the approver.

[Setup](https://github.com/mahmoudAli-lab/Fourline/blob/v0.4.0/docs/quickstart.md) · [Claude Code, Codex and other providers](https://github.com/mahmoudAli-lab/Fourline/blob/v0.4.0/docs/providers.md) · [12 skills](https://github.com/mahmoudAli-lab/Fourline/blob/v0.4.0/docs/skills.md) · [Help](https://github.com/mahmoudAli-lab/Fourline/discussions) · [MIT](https://github.com/mahmoudAli-lab/Fourline/blob/v0.4.0/LICENSE)
