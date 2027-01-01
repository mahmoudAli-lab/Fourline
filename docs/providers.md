# Providers and role routing

Fourline uses one text request per role. The default provider is `manual`, which sends nothing to an AI service automatically. A new task snapshots the provider settings. A single job can use different tools for development and review.

## Manual ChatGPT, Claude or another assistant

1. Set `"provider": "manual"` in `.fourline/config.json` or pass `--provider manual` on a new job. If using a mixed configuration, remove the role overrides for a fully manual run.
2. Select the tracked files needed to solve the task. This example runs from the demo repository printed by `fourline demo`.

```sh
fourline new threshold "Add a token budget check to canRun. Allow requests up to and including the remaining budget. Test all three cases." --provider manual --include agent.mjs --include agent.test.mjs
fourline run threshold
```

3. Open the reported `prompt.md`, review the data and paste it into a fresh conversation with the assistant of your choice. Keep the role instructions and task data together. Use approved services for private material.
4. Save only the response as a UTF-8 file named `reply.txt` outside the job worktree. For story and plan, use Markdown. For other roles, use the JSON format requested in the prompt. No API key is needed for manual exchange.
5. Submit the file. The CLI parses the response, validates proposed edits and advances. It prints the next prompt or checkpoint.

```sh
fourline respond threshold /path/to/reply.txt
fourline status
```

6. Repeat for each new prompt, replacing the response file each time. At each approval review the artifact before using `fourline approve threshold story`, `plan`, `checks` or `commit` with the same command prefix. Read [the setup guide](quickstart.md#6-review-each-checkpoint) for the full sequence.

The intake response could look like this.

```json
{
  "decision": "accept",
  "risk": "medium",
  "area": "backend",
  "summary": "The agent accepts all requests. Add a budget check in agent.mjs and test an exact fit and an overrun."
}
```

Manual mode is a file exchange. A normal chat has no automatic access to the worktree.

## Codex CLI

Install [Codex CLI](https://developers.openai.com/codex/cli/) and authenticate with the method available to you. [Codex authentication](https://developers.openai.com/codex/auth/) includes ChatGPT sign-in. From the project root, run the commands below.

```sh
codex login
codex login status
fourline new boundary "Add a token budget check to canRun. Allow requests up to and including the remaining budget. Test all three cases." --provider codex
fourline run boundary
```

Fourline runs `codex exec --ephemeral --sandbox read-only --json -` with the prompt on standard input and extracts the final assistant message and token counts from a completed JSONL turn. Review your Codex settings and any tools configured in the project or your account. The provider may inspect additional files. See [non-interactive execution](https://developers.openai.com/codex/noninteractive/).

## Claude Code

Install [Claude Code](https://code.claude.com/docs/en/quickstart). Start `claude` interactively in a trusted directory once and complete its authentication steps. Exit that session before using automated mode.

```sh
fourline new boundary "Add a token budget check to canRun. Allow requests up to and including the remaining budget. Test all three cases." --provider claude
fourline run boundary
```

The adapter uses print mode with a JSON result envelope, disables session persistence and slash commands, and requests Read, Glob and Grep. It does not grant Bash or file-editing tools. The working directory is the job worktree. Review your local settings, integrations and hooks. See the [CLI reference](https://code.claude.com/docs/en/cli-reference).

For [guided mode](skills.md), use the standalone skill directly. To operate an existing CLI job through the skill, explicitly request runner mode and specify the job ID. Use the manual provider to let the active assistant answer role prompts. Only the operator should approve a runner stage.

## Direct APIs

These modes send the assembled prompt to the selected provider. They have no filesystem tools, so include needed source files explicitly. API billing and access are separate from chat or CLI access. Choose a model available to your API project that can follow the response contract.

| Provider | Required environment variables | Endpoint |
| --- | --- | --- |
| `openai` | `OPENAI_API_KEY` and `OPENAI_MODEL` | [OpenAI Responses](https://developers.openai.com/api/docs/quickstart) |
| `anthropic` | `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` | [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create) |

Inject credentials through your shell’s secret manager or CI secret store. Fourline does not read `.env` files. Never put tokens in the task, command arguments, code, Git or issue. A private application may require an approved enterprise gateway. You can use the command adapter for that.

```sh
fourline new threshold "Add a token budget check to canRun. Allow requests up to and including the remaining budget. Test all three cases." --provider openai --include agent.mjs --include agent.test.mjs
fourline run threshold
```

The OpenAI adapter requests `store: false`. Check each service’s data-use and retention policies before sending anything. The CLI records supplied token counts or reported cost when available. Fourline supports [optional price estimates and per-job limits](runner-controls.md#track-usage-and-set-limits). HTTP failures require manual recovery.

## Mix and change providers

In the configuration, use per-role overrides for a separate reviewer.

```json
{
  "provider": "claude",
  "roleProviders": {
    "plan": "codex",
    "review": "codex",
    "security": "manual"
  }
}
```

Merge the snippet into the generated config. Keep its checks, timeout and remaining settings. Override the default when creating a job with `--provider` and all reviewers with `--reviewer`. Role overrides take precedence over the default. Change an unfinished job with one of these commands, then run it again.

```sh
fourline use threshold manual --role review
fourline run threshold
```

`fourline use threshold manual` switches **all remaining roles** when the saved policy allows it and clears per-role overrides. It leaves prior outputs and approvals in place. If a pending prompt changes, generate a fresh prompt with `fourline run threshold` before sending a response. An old answer may describe the wrong role.

## Parallel reviewers

After the approved checks pass, the runner always asks `review` to check correctness. Medium and high risk or matches in `securityGlobs` add `security`. Frontend and fullstack jobs, or edits to common UI templates and stylesheets, add all three specialist roles.

| Role | Focus |
| --- | --- |
| `ui` | Visual hierarchy, design tokens, responsive layout and component states |
| `ux` | Task flow, feedback, validation and recovery |
| `accessibility` | Focus, keyboard operation and accessible names |

Each role gets its own instructions and the same proposed diff and check results. Source reviews cannot establish how a page renders. With Fourline v0.7.0 or later, [add a browser check and screenshots](visual.md) to give all three specialists evidence from a real interaction. Use `roleProviders.ui` or `roleProviders.ux` for dedicated routes. If omitted, these inherit the accessibility route, then the job default. The `--reviewer` option overrides all five routes.

Up to five automated reviews can run concurrently per job. Account for this when choosing `--jobs` or using a local model. Each role can incur a separate charge. For a token or cost limit, the runner checks the budget before each call and runs them in sequence. Manual roles retain one prompt at a time. One reviewer requesting changes sends all findings to a single repair round. When a provider fails, resume with `fourline run ID` to request only missing verdicts on the current tree and round. A changed patch needs approval, new checks and new reviews.

## Require an independent reviewer

Fourline supports `--independent-review` on `factory`, `new` and `sync`. Set it before starting a job. A reviewer selected with `--reviewer` alone controls routing. Add the flag to enforce separation.

```sh
fourline new dates "Reject invalid date ranges and add tests" --provider claude --reviewer codex --independent-review
fourline run dates
```

To make this a project default, merge these fields into the generated configuration, keep your real checks and run `fourline doctor`.

```json
{
  "provider": "claude",
  "independentReview": true,
  "roleProviders": {
    "review": "codex",
    "security": "codex",
    "accessibility": "codex"
  }
}
```

- Fourline checks all potential code, test and repair writers against every review route, including security, UI, UX and accessibility. Previous writers still count after a provider change.
- For CLI routes, Fourline treats Claude Code and Anthropic as one family, and Codex and OpenAI as another. It trusts the configured CLI. Check any custom gateway or model routing yourself.
- The reviewer receives the request, story, plan, selected sources, staged diff and check results. Fourline omits the writers’ explanations and earlier verdicts from that prompt.
- If a reviewer fails, fix the provider and run `fourline run dates` again. The CLI will wait for a valid result. No writer fallback or automatic approval is available.
- Manual and custom command adapters do not establish model identity. They remain available for ordinary workflows and for planning roles.

### Two models on one API

For a single direct API, choose two distinct model IDs available to your account. Set `OPENAI_API_KEY` and `OPENAI_MODEL` for the writer, then supply the reviewer model. The same pattern works with `anthropic` and its environment variables.

```sh
fourline new dates "Reject invalid date ranges and add tests" --provider openai --review-model YOUR_SECOND_MODEL_ID
```

The `--review-model` option enables independent review. In project settings, set both `independentReview: true` and `reviewModel` to use this option. All review roles must use direct APIs. Fourline checks the model IDs returned by the APIs and rejects missing IDs or a reviewer resolving to a writer’s model. It records provider, model when available, tree, round and verdict in the private job history. A new repair round needs a fresh review.

## Custom commands and local models

Set the default provider to `command`. Supply a trusted executable and its arguments as an array. The executable receives the prompt on stdin, runs in the isolated checkout, and returns a single response on stdout. Send diagnostics to stderr and return a nonzero exit code for failure. It must leave the checkout unchanged. Fourline supplies no OS sandbox to a custom command.

```json
{
  "provider": "command",
  "command": ["{node}", "/absolute/path/to/Fourline/examples/command_adapter.mjs"]
}
```

The `{node}` placeholder uses the same Node executable as Fourline. The [example adapter](../examples/command_adapter.mjs) sends requests to a running [Ollama generate endpoint](https://docs.ollama.com/api/generate) on loopback. Install a suitable model separately, set `OLLAMA_MODEL` to its installed name, and include relevant files. Choose a model with enough context and reliable JSON output. On Windows, use forward slashes in JSON paths such as `C:/Tools/Fourline/examples/command_adapter.mjs`.

## Response protocol

| Role | Output |
| --- | --- |
| `intake` | JSON with `decision` (accept, clarify, decline), `area` (backend, frontend, fullstack), `risk` (low, medium, high), and `summary` |
| `story`, `plan` | Markdown text, up to 16,000 characters |
| `backend`, `frontend`, `tests`, `repair` | JSON with `summary` and `edits` |
| `review`, `security`, `accessibility`, `ui`, `ux` | JSON with `verdict` (pass or changes) and `summary` |

```json
{
  "summary": "Allow a request only when its token count fits the remaining budget.",
  "edits": [
    {
      "path": "agent.mjs",
      "before": "return true;",
      "after": "return requested <= remaining;"
    }
  ]
}
```

Use forward-slash relative paths. For existing files, each nonempty `before` must match once in the current text. Use `null` only when creating a new file, with its complete text in `after`. Edits are applied in order. The runner rejects path traversal, protected files, ignored new files and ambiguous edits. An empty set of changes cannot reach commit. The tests role and builders are differentiated by instructions. Use protected paths for hard file restrictions.
