# Let Fourline prepare one draft under a local policy

Use this source preview for a narrow, low-risk task in a trusted checkout. A maintainer first authorizes a specific request, base commit, provider configuration, budget, check environment, files and delivery choice. After that, a single CLI invocation can plan, edit, test, repair, review and open a **draft**. No listener watches labels or runs arbitrary issues. Supervised mode remains the default.

Start with [plan-only](planning.md) if the scope is uncertain. Use [supervised mode](operations.md#supervised-factory) when editing sensitive paths, running host commands or deciding each step yourself.

## Prepare a disposable project

1. Use a clean Git checkout on the named branch you intend to target. For a draft, check that the branch and its commit match the remote. Inspect `git remote -v`, `gh auth status` and the project's Git configuration, hooks and filters. Use least-privilege credentials. **Git hooks run on the host.** Avoid unattended execution if hooks, filters or other local programs can execute the proposed code.
2. Run `fourline init` if needed. Review `.fourline/context.md` and `.fourline/config.json`. Set up a [direct OpenAI or Anthropic API](providers.md#direct-apis) with its key and model in the operator environment. Check all role overrides, including reviewer routes. Manual, command and coding CLI adapters are unavailable for this mode.
3. For a dependency-free Node project with built-in tests, merge the keys below into the existing configuration. Use your own trusted offline image and checks for other stacks.

```json
{
  "version": 2,
  "provider": "openai",
  "roleProviders": {},
  "execution": { "type": "docker", "image": "node:24-bookworm-slim", "network": "none" },
  "checks": [["node", "--test"]],
  "usage": { "maxTokens": 120000 },
  "shareFailureOutput": false,
  "maxRepairs": 1
}
```

```sh
docker pull node:24-bookworm-slim
fourline doctor
```

Docker isolates the checks only. Test commands can read the entire permitted repository export. Review [the Docker requirements and spending limits](runner-controls.md), especially when you need dependencies offline. A token limit or USD limit with appropriate price data is required. Each request can exceed the remaining allowance. Set provider-side limits as well.

## Preview, authorize and run

Choose a new, open issue on the GitHub origin. Replace the sample number and paths. List every file the job may edit, including new files. Tracked paths also supply source context to the providers. Do not import this issue into another job first.

```sh
fourline authorize --issue 42 --allow src/counter.js --allow test/counter.test.js --auto-pr
```

Read the request, context, paths, branch, revision, commands, Docker image ID, models, budget, repair count and destination. Treat the preview as private. This step makes no model calls. If the scope is acceptable, repeat the command with the fingerprint printed by the preview, replacing `REVIEWED_FINGERPRINT` below.

```sh
fourline authorize --issue 42 --allow src/counter.js --allow test/counter.test.js --auto-pr --confirm REVIEWED_FINGERPRINT
fourline factory --issue 42 --mode autonomous --auto-pr --json
```

The runner accepts 1–24 exact non-sensitive paths. A wildcard, protected path, configured security match or disallowed request stops the job. The model must accept the request as low risk. Every repair stays within the approved files and needs checks and review on its own tree. The history records the policy fingerprint as the source for each decision. Inspect the result's `stage`, `deliveryStatus` and `pr`. A successful draft ends at `published` with `deliveryStatus` set to `draft`. GitHub checks and human review still follow. The runner never marks an autonomous draft ready or merges it.

For a **local-only issue**, omit `--auto-pr` from all three commands. For a **local task**, use the same named task text and ID throughout.

```sh
fourline authorize "Fix the counter boundary" --id counter --allow src/counter.js
fourline authorize "Fix the counter boundary" --id counter --allow src/counter.js --confirm REVIEWED_FINGERPRINT
fourline factory "Fix the counter boundary" --id counter --mode autonomous
```

## Stop or recover

- Inspect the saved state with `fourline show gh-42` and `fourline usage gh-42`. Stop an active process with Ctrl+C. Run `fourline authorize --revoke gh-42` to remove permission for subsequent steps. Revocation cannot recall an in-flight call, a pushed branch or an existing draft.
- Use `fourline factory --resume gh-42` after a transient problem. It can retry delivery. Check GitHub first if the network failed. A matching remote commit or draft can be reused. A moved branch, conflicting PR or changed issue stops delivery. Verification and GitHub writes are separate operations, so inspect any partially completed push or draft yourself.
- For an unchanged, uncommitted issue that needs human decisions, use `fourline refresh gh-42 --supervised`. Review the saved provider settings and start the new revision with `fourline factory --resume gh-42-r2`. This creates a fresh worktree, approvals and budget. Old edits, spend and history stay with the original job. The replacement starts with local delivery. For an edited issue, review `issue.diff` and use `fourline refresh gh-42` instead.
- Local task permissions cannot be upgraded to publish. Start a fresh supervised task with a different ID when needed. Bulk runs and the live dashboard cannot advance autonomous jobs.

The grant in Git's private Fourline directory relies on local filesystem trust. Its fingerprint detects a changed request or configuration. Anyone with write access to the runner's state can change local evidence. Use protected branches and required independent checks on GitHub.
