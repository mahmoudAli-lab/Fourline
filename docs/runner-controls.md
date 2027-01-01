# Run isolated checks, measure usage and repair CI failures

These commands require Fourline v0.5.0 or later. If building from source, run `npm ci`, then use `node /absolute/path/to/Fourline/dist/cli.js` wherever you see `fourline`. Verify the executable with `fourline ci --help` and `fourline usage --help`. Both should print a command signature.

Run the remaining commands in a trusted application with a Git commit. Use `fourline init` once if needed. Inspect `.fourline/config.json` before creating a job. New jobs snapshot the configuration. Existing jobs keep their settings.

## Choose a check environment

With no `execution` setting, checks run on the host as before. Use version **2** of the configuration when adding `execution`, `usage` or both. Version **1** remains supported for the original settings. Older runners reject version 2, which protects a team from accidentally skipping a budget or running Docker checks on the host. Finish active jobs before downgrading.

For a dependency-free Node project with built-in tests, merge these settings into the configuration. Keep the existing provider, timeouts, file restrictions and repair limits. Each snippet is a subset of the full configuration.

```json
{
  "version": 2,
  "checks": [["{node}", "--test"]],
  "execution": {
    "type": "docker",
    "image": "node:24-bookworm-slim",
    "network": "none",
    "cpus": 1,
    "memoryMb": 1024,
    "pids": 128
  }
}
```

```sh
docker pull node:24-bookworm-slim
fourline doctor
fourline new dates "Reject invalid date ranges and add boundary tests" --include dates.mjs
fourline run dates
```

Replace `dates.mjs` with a tracked file. Respond to each [manual prompt](providers.md#manual-chatgpt-claude-or-another-assistant) or use your configured provider. At the checks gate, verify the patch, commands, image and limits with `fourline show dates`. Only then run `fourline approve dates checks`.

- Use a trusted local Linux Docker daemon and a Linux image with `sleep`, `cp`, `sha256sum` and your toolchain on PATH. The runner resolves the local image ID and never pulls it automatically. Pin an image digest for reproducibility. The check log records the image ID.
- The example shows the default limits. CPUs can range from 0.1 to 16, memory from 128 to 16,384 MiB and processes from 16 to 1,024. The container runs as UID and GID 65532, with a read-only root, no Linux capabilities, no privilege escalation and no external network.
- The only host mount is a read-only temporary export of allowed regular files from the staged index. Git metadata, local configuration, ignored build output and [excluded paths](../src/workspace.ts) such as `.env` and `.npmrc` stay out. Submodules and symlinks stop setup. Check that the included files contain no secrets.
- Commands share a temporary writable copy at `/workspace` within one round. The runner verifies file contents after each successful command. Build output disappears on cleanup. The process timeout applies to each check. Docker setup, timeout or integrity failures block the job. Inspect the private log, fix the environment, run `fourline recheck dates` and review the checks again. There is no host fallback.
- Networking stays off. For projects that restore packages, supply a prebuilt toolchain and a readable offline dependency cache. For example, prepare an image with an npm cache at `/opt/npm-cache` and test `npm ci --offline --cache /opt/npm-cache` under the same permissions before authorizing it. A standard image alone cannot restore arbitrary dependencies offline.
- This setting isolates **project checks**. Providers, custom model commands, Git hooks and filters, GitHub access and the runner still execute on the host. A trusted Docker daemon and image are required. See [security boundaries](../SECURITY.md).

## Track usage and set limits

Usage reports work without a pricing file. Run these commands in the application checkout.

```sh
fourline usage
fourline usage dates
fourline usage dates --json
fourline board --open
```

The report groups automatic calls by role, provider and reported model when available. It includes retries and rejected replies. Manual and scripted demo responses are outside the meter. The dashboard shows known tokens, reported cost, estimated cost and missing measurements. The exported JSON contains `total`, `byRole` and `jobs`. It omits prompts, raw logs and credentials.

To opt in to limits, merge the following fields into the same configuration. The numbers are illustrative. Replace them with your own contract rates in USD per million tokens, including cache rates when relevant.

```json
{
  "version": 2,
  "usage": {
    "maxTokens": 150000,
    "maxUsd": 4,
    "prices": {
      "openai": { "input": 2, "output": 8, "cachedInput": 0.5 },
      "anthropic/your-model-id": { "input": 3, "output": 15, "cachedInput": 0.3, "cacheWrite": 3.75 },
      "codex": { "input": 2, "output": 8 }
    }
  }
}
```

Either limit can be omitted. An adapter-reported USD amount takes precedence. Otherwise a matching reported model rate, requested model rate or provider rate supplies the estimate, in that order. Unspecified cache prices use the input rate. Input totals count cache reads and writes once. Codex requires a CLI with JSONL support and a provider-wide rate for a USD budget. Claude Code can supply its own total. A custom command has unknown usage and cannot run under a limit.

**Limits apply between calls, per job.** One request can exceed a limit. Parallel jobs, refreshed revisions and linked repair jobs each have their own allowance. Use provider billing controls for an account-wide cap. A missing measurement under a corresponding limit pauses subsequent automatic calls, including after an interrupted request. Review the provider account before retrying. Unknown cost does not imply free usage.

If a measured total reached a limit, review it and increase the allowance explicitly. The budget command records the change without running a model.

```sh
fourline usage dates
fourline budget dates --tokens 200000 --usd 5
fourline run dates
```

Raising a limit cannot resolve missing data. If policy allows, switch to manual mode. For incomplete data under strict independent review, reconcile the account, correct the provider configuration and start a new job. Job history stays intact.

## Turn failed CI into a repair job

Use either a failed GitHub Actions run ID or a local UTF-8 failure log. Choose a new job ID. No model or project check runs during import.

```sh
fourline ci fix-tests --run 123456789 --include src/orders.ts --include test/orders.test.ts
fourline show fix-tests
fourline run fix-tests
```

For GitHub, sign in with `gh` and use a version supporting `gh run view --json`, `--attempt` and `--log-failed`. The command verifies the origin, run ID, failed conclusion and head commit against the current committed revision before reading the failed steps of that attempt. If the run failed on another commit, select that trusted revision first.

For a Fourline branch that already has a reviewed commit, use the parent job as the source. It supplies the branch, revision, includes, check settings and reviewer policy. New approvals and new reviews are mandatory. The original issue must remain current.

```sh
fourline ci fix-invoices --run 123456789 --from invoices --include src/invoices.ts
```

For another CI service, save a redacted excerpt outside the repository. You are responsible for matching this input to the revision. The command accepts regular files up to 4 MiB.

```sh
fourline ci fix-local --log ../failed-step.txt --include src/orders.ts --provider manual
```

The analyzer identifies likely test, build, lint, dependency and infrastructure failures. It keeps short diagnostic codes, selected file locations and fixed troubleshooting guidance. Raw log lines, arbitrary job names, instructions and commands stay out of the generated brief. Check the original logs locally and supply missing context with feedback. A classification alone cannot prove root cause.

After intake, approve the story and plan individually. The repair role proposes changes and the tests role checks coverage. Review the patch before approving execution. The configured local checks and reviewers run again. A new failure can trigger the existing bounded repair loop. Each new patch needs another checks approval.

A final approval creates a local commit. The separate `fourline pr ID` command opens a draft against the recorded base branch. A linked repair targets the parent branch, which must be available on GitHub. CI repair jobs never push directly to the failed branch, rerun a remote workflow without a new submission, merge or deploy. Confirm the remote checks on the new revision. [Automatic delivery](operations.md#automatic-github-delivery) is available only for new jobs created with `factory`, `new` or `sync`.
