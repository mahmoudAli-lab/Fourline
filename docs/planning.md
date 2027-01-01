# Preview a change with plan-only mode

Run from a Git project with a first commit. This works before `fourline init` and before the project has any test commands. Start with a task, a UTF-8 brief, or an open GitHub issue. These commands are alternatives.

```sh
fourline factory "Keep filters when returning to search results" --mode plan-only
fourline factory --file ../brief.md --mode plan-only --json
fourline factory --issue 42 --mode plan-only --include src/booking.ts
```

Replace the issue number and file path with your own. The GitHub option reads the title and body with your authenticated GitHub CLI. A label, comment or instruction in the issue cannot start a job.

## What to inspect

The default preview is a local planning outline. It lists the request, acceptance criteria to refine, files to inspect, proposed steps, check suggestions and questions to resolve. Check the boundary cases and the scope of the change before starting work.

- **With an assistant** · The text output ends with a prompt you can inspect and paste into ChatGPT, Claude or another approved assistant. Repeat `--include` for relevant files. It reads committed text from `HEAD`, excluding staged and unstaged edits. Built-in exclusions and project `protected` patterns apply. At most 24 selected files and 120,000 bytes of source are allowed.
- **With automation** · `--json` returns the preview, commit, requirement revision and `stopReason: "planned"`. It omits the copyable prompt. Treat the result as private because the request or a model response can contain sensitive information.
- **With a direct API** · An explicit `--provider openai` or `--provider anthropic` sends the request and only explicitly selected file contents to that provider for a single proposed story and plan. [Set the API key and model](providers.md#direct-apis) first. Each invocation can incur charges. Use manual planning if project spending limits are configured because previews have no saved job ledger.

Planning defaults to manual even if your project normally uses an automatic provider. Local model commands and custom command adapters are disabled in this mode. Worktree changes, project checks, approval decisions and remote writes are outside the preview.

## Start work separately

A preview creates no branch, job or worktree. A local `--id` only labels the output. To implement an approved scope, [initialize the runner](quickstart.md#4-set-up-an-existing-git-project) and start a supervised job. Fourline reads the current requirements again and asks for fresh approvals.

```sh
fourline factory --issue 42 --mode supervised --include src/booking.ts
```

Delivery flags and `--resume` are unavailable in plan-only mode.
