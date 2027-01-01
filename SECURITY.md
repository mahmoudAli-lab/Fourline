# Security and privacy

## Guided skills

Guided mode uses the assistant's existing permissions. A Markdown instruction cannot enforce an approval, sandbox commands or protect a branch. Review project instructions, copied guides, proposed edits and tool requests. Do not share confidential source or raw credentials with an unauthorized provider. The optional runner's protections below apply only to jobs it manages.

Fourline is a local development tool for trusted projects. Start with its offline demo. Use disposable environments without production credentials for sensitive tasks.

## What executes

- An operator selects a trusted repository, provider and check commands. Inspect Git config, filters, hooks, project skills, dependency installation scripts and CLI settings before starting. Git operations themselves can invoke configured programs.
- The built-in coding CLI adapters request limited read access and expect structured responses. A provider may access more than the explicitly included files, depending on its own configuration. Custom commands run as your operating-system user. Their trust boundary is the process you supply.
- Only the runner applies structured literal edits. It rejects absolute paths, traversal, symlinks, common credential paths, Git internals and selected tool and workflow directories. This is a conservative filter. It cannot recognize every secret, dangerous dependency or business rule.
- The runner checks Git state before advancing. Ignored files, system configuration, external services and subprocesses are outside the Git tree. Worktree separation does not isolate a malicious process.
- Approval to run tests executes project-controlled code, including changes to scripts or dependencies. Inspect the patch and commands first. Common provider and cloud credential variables are removed for the checks, but local files, credential stores and other environment variables can remain accessible.
- The local operator owns the job JSON, policy and approvals. This is a workflow aid. For independent enforcement use protected branches, required CI, code owners and organizational controls. Never grant untrusted issues or pull requests unrestricted access to an authenticated runner.

## Runner controls

The version 2 configuration enables optional [Docker isolation and spending limits](docs/runner-controls.md). Keep the runner version consistent across machines. Check which executable is in use before resuming a job.

Docker applies to approved project checks only. The runner exports the allowed staged files to a private temporary directory and mounts that export read-only. A non-root container works in memory with networking disabled and limited CPU, memory and processes. It shares the Docker host's kernel. Trust the image, daemon, host, Git configuration and filters. Keep secrets out of the repository and image. Review all commands and output. A hard shutdown may require cleaning up a temporary directory or container after verifying ownership.

CI analysis treats log text as untrusted. It extracts fixed categories, code identifiers and references to explicitly included files. Check provenance yourself for local logs. GitHub run imports require matching commit IDs and read access to the selected run. The runner never executes log contents. Model-generated repairs still require all four decisions.

Usage reports disclose provider activity and may include model names. Protect them like job metadata. Limits are per job and evaluated between calls. Use provider-side controls to manage actual billing.

## Execution modes, live controls and browser evidence

- [Autonomous mode](docs/autonomy.md) accepts one local grant for an exact job. Anyone who controls local Git metadata or the runner can change that grant or its history. Review the request and all project context. Inspect Git filters and hooks before authorization. They execute on the host even when checks use Docker. Never run this mode on untrusted checkouts or with hooks that can execute proposed code. A push or draft can remain on GitHub if a later verification fails.
- The [live dashboard](docs/live.md) binds to loopback. Keep the private link and session token out of logs, chat and shared screens. Anyone with local access and the token may act with the runner's authority. Avoid port forwarding. Stop the server after use.
- [Browser reviews](docs/visual.md) execute trusted host code. Use synthetic data, isolate the browser and inspect the capture script. Sharing screenshots with direct APIs requires explicit operator consent. Manual attachments are your responsibility.
- [Plan-only mode](docs/planning.md) defaults to a local outline. Explicit API previews send the request and selected source to the configured endpoint and may incur costs.

## Data flow

Manual mode writes a local prompt. Direct API modes send the prompt, which may contain the task, selected source code, project context, file names, test command arguments, prior decisions and a diff. The default omits raw failed check output from the repair prompt. CLI providers can gather additional context. Review any uploaded files and restrict access to job directories. Keep secrets out of all prompts, configs and logs. Apply your organization’s data residency, model approval and retention rules.

The private dashboard includes project and branch names, task titles, file names, check results, Git identifiers and timing. The optional `board --details` writes role summaries, including the story, plan and reviewer comments, to a separate private file. Review any snapshot before sharing. By default only `fourline pr` publishes. With `--auto-pr` or `--auto-merge` on a new job, commit approval also publishes. Read the PR text and verify the target first. It may contain model-generated links, mentions or issue references. Never attach job data to a public issue.

## Opt-in GitHub delivery

For automatic merge use a trusted checkout, least-privilege GitHub credentials and protected branches with up-to-date required checks. Approval also permits a second run of the configured checks on the committed tree. The runner checks the base revision and supplies an expected head SHA to GitHub. A base or issue change in the interval between a read and the merge request is still possible. Branch rules and independent review remain important. Path matching cannot classify all business risks. Use draft-only delivery when the change needs a human decision on GitHub. See [delivery rules](docs/operations.md#automatic-github-delivery).

## Reporting an issue

Use the repository’s private vulnerability reporting page if enabled, or contact the maintainer privately through a verified channel. Include the version and a minimal example with synthetic data. Keep credentials, private code and personal data out of reports.
