# Fourline product and engineering review

Reviewed on 30 December 2026 against the source build with the P0 and P1 changes. The v0.4.0 download has a smaller feature set. This review uses repeatable exercises and a code inspection. It does not infer adoption from downloads, visits or CI runs.

## What should people remember?

**Fourline takes an AI-proposed change through four human decisions and records which revision passed the checks.** A developer can stop after a local commit. The provider can change while the operator keeps the story, plan, test evidence and review history.

Lead with one concrete example. In the [offline shipping demo](quickstart.md#2-preview-the-dashboard-and-run-the-offline-exercise), an exact boundary test exposes an error, a repair changes the comparison, and the original checkout stays clean. Show this before asking someone to configure a key, a provider or GitHub.

| Audience | First useful outcome | What to keep visible |
| --- | --- | --- |
| Developer evaluating the idea | See a failing test, inspect a repair and compare the two branches | The demo uses scripted responses and approvals. Git and tests are real. |
| Developer in an existing assistant | Start one [guided skill](skills.md) and review the story | The assistant controls the conversation and permissions. |
| Team using multiple models | Run a task with the CLI, review the patch and verify the tested tree | Provider choice, four decisions, reviewer identity and check commands |
| Maintainer diagnosing CI | Create a [repair job](runner-controls.md#turn-failed-ci-into-a-repair-job) from a failed revision | Origin, failing revision, possible cause, checks and target branch |

## Findings from a clean installation

The local exercise installed the npm archive offline into an empty prefix. It used the installed binary in a separate repository. The CLI has no runtime npm dependencies. Its [package manifest](../package.json) exposes a command. There is currently no supported TypeScript import API or published declarations.

- **First success.** The offline exercise reached a local commit on the second round. The printed log and diff paths made the failure and repair inspectable. A new user also needs to know that `demo --dir` requires a fresh directory outside another checkout. The default `demo` chooses one.
- **Manual use.** Starting from the demo repository, a synthetic failure log and two included files, the repair took 12 state-changing CLI invocations. These were `ci`, `run`, six scripted `respond` commands and four approvals. The checks passed, the original branch remained clean and no model was called. This is a reproducible example, not an average user session. Each extra review or repair adds steps.
- **Assurance.** The [engine](../src/engine.ts) separates check and commit approvals. The [review policy](../src/review.ts) ties strict reviewer evidence to the tested tree and round. The [issue guard](../src/issues.ts) checks changes to the title and body. Preserve these behaviors in any shorter workflow.
- **Limits.** The Docker option covers project checks. Git filters, provider commands and GitHub access still use the host. A job budget checks the next call. The P1 analyzer classifies failure signals and suggests an investigation. It cannot prove the cause of an arbitrary failure. Provider credentials and real bills are outside the automated suite.

## Prioritized improvements

The priorities below are proposals. The commands in the acceptance criteria describe future work unless linked to an existing command.

| Order | Observed friction or risk | Recommended change | Acceptance test |
| --- | --- | --- | --- |
| 1 · Usability | A manual user moves repeatedly between a prompt file, reply file and terminal. The source build and stable download can show the same version. | Add a guided terminal session with an explicit job ID, current decision, paste or file input and a visible stop action. Add build and capability output to `doctor --json`. Keep each approval separate. | Complete a manual repair from one session, interrupt after the plan and resume in another terminal. Verify that no extra command or model call occurs during resume. An older install identifies unsupported settings before work starts. |
| 2 · Durability | [Atomic writes and locks](../src/core.ts) protect individual files. Applying an edit, recording a response, creating a commit and saving job state are separate operations. A crash can leave Git ahead of the saved job. | Journal operations with a stable attempt ID, expected tree and completion record. Provide a read-only recovery report before offering a repair. Keep human intervention for unknown provider charges or divergent work. | Interrupt immediately after a paid reply, an index write, a local commit and a push. Reopen each fixture. Demonstrate no automatic duplicate charge, commit or push, and no removal of operator changes. |
| 3 · Flexibility | The CLI, adapters and dashboard depend directly on the job shape. Adding a provider touches several modules. | Define small typed interfaces for providers, check executors, CI readers and storage. Add an adapter capability table for usage, model identity and read access. Start inside one package. | Integrate a second CI reader or a fake executor using the same contract tests and no change to the four approval transitions. |
| 4 · Team integration | Calling compiled files under `dist` couples consumers to internal details. | Publish a narrow API with typed results and declarations, explicit package exports and documented errors. Begin with reading status and usage. Keep execution and publishing separate and explicit. | Install the packed build into a TypeScript consumer without repository source. Import public types, read a saved job and verify no side effects. Keep previous CLI commands passing. |
| 5 · Scale | [Project.list](../src/project.ts) loads every job, including complete histories, on each report. A malformed record can stop the list. | Index small summaries, validate stored schemas and report corrupt jobs individually. Add a private archive and a dry-run retention command. | Generate 1,000 jobs, corrupt one record, measure status latency and memory, then verify all other jobs remain visible and active worktrees are untouched. |

## Suggested code boundaries

Make the first change by moving one adapter at a time behind an interface. Preserve the existing package and command names while the code moves.

| Boundary | Current code | Responsibility |
| --- | --- | --- |
| Domain | `model.ts`, `review.ts`, budget calculations | Pure rules for transitions, costs, approvals and identity |
| Application | `engine.ts`, CI repair orchestration | Execute one transition, validate evidence, record outcomes and request the next decision |
| Adapters | `providers.ts`, `isolation.ts`, `github.ts`, Git commands and job files | Contain transport, parsing, timeouts, file access and provider-specific errors |
| Interfaces | `cli.ts`, `dashboard.ts`, a future public API | Present the same compact job summary and next action without exposing private state |

Keep the dashboard offline by default. It should show when a snapshot was generated, what is waiting, what will execute, and which usage figures are incomplete. Keep approvals in a trusted, current session.

## How to measure actual adoption

Start with five volunteer developers across a Node project, a .NET solution and a mixed repository. Give them the same change request with a failing boundary case. Ask each to try the demo, run one real task and return to it after an interruption. Record only agreed outcomes and durations. Do not collect code, prompts, logs, branch names or provider credentials.

| Measure | Collection method | First decision |
| --- | --- | --- |
| Time to first result | Time from reading setup to inspecting a passing demo diff | If setup dominates, simplify the installation path before adding providers. |
| Activation | Participants who reach a reviewed commit in their own repo divided by participants who start | Record the exact stop point. Prioritize the most common blocker. |
| Recovery | Interrupted tasks resumed at the expected decision without duplicate work | Treat lost work or repeated external actions as release blockers. |
| Value of repair | Jobs passing the same failing check after a repair divided by jobs attempting a repair | Review recurring environmental failures separately from code defects. |
| Cost visibility | Metered calls with known usage and price divided by automatic calls, with unknowns counted | Report coverage alongside cost per completed job. Verify estimates against authorized provider records. |

The pilot should determine the next investment. The highest-value experiment is whether a developer can recover a real failed test, explain the fix and resume safely without help.
