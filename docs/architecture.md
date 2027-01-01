# Architecture and trust boundaries

Fourline offers two entry points. The default [guided workflow](skills.md) lives entirely in Markdown. The assistant uses its host tools and current conversation. Optional specialist guides can run independently. Pauses are behavioral instructions. No background process records state, verifies changes or launches other agents.

The optional TypeScript CLI owns a separate workflow. Git supplies worktree isolation and content identities. The runner decides which transition is allowed. Each provider sees one role prompt and returns a proposal. Humans make the approval decisions.

The [supervised factory command](operations.md#supervised-factory) selects one saved job or creates one through the existing task and GitHub adapters. It checks the selected job's update time again under the job lock before running the engine. A separate delivery step reads the saved publication policy. Neither step issues approvals. New approval events record `cli` or `demo` as the decision source. This distinguishes scripted demo decisions from explicit commands. It does not authenticate the person running a command.

## Runner workflow from task to branch

```mermaid
flowchart TD
    A[Brief or approved GitHub issue] --> B[Create branch and worktree from HEAD]
    B --> C[Intake and source map]
    C -->|Clarify or decline| D[Operator feedback]
    D --> C
    C -->|Accept| E[Story]
    E --> F{Approve story}
    F --> G[Plan]
    G --> H{Approve plan}
    H --> I[Selected builders in sequence]
    I --> J[Tests role]
    J --> K[Validate and stage literal edits]
    K --> L{Approve changes and commands}
    L --> M[Run project checks]
    M -->|Passed| N[Code review and selected specialists]
    M -->|Failed| O{Repair budget available}
    N -->|Changes requested| O
    O -->|Yes| P[Propose a repair]
    P --> K
    O -->|No| Q[Blocked for operator]
    N -->|Passed| R{Approve local commit}
    R --> S[Reviewed branch]
    S --> T[Optional GitHub draft PR]
    T -->|Automatic merge selected| U{Eligible and checks passed}
    U -->|Yes| V[Squash merge]
    U -->|No| W[Wait or escalate]
```

The **four** operator decisions are story, plan, checks and commit. Publishing is a separate action by default. Per-job flags can attach draft publication or guarded merging to the commit decision. Exiting between steps is supported. Provider calls can repeat if interrupted before a checkpoint.

### Decision rules

- An intake response identifies a likely scope, risk and whether a clarification is necessary. A detail that changes acceptance criteria goes back to the operator.
- Backend includes libraries and generic code. Frontend targets client code. Fullstack runs backend, then frontend on the staged changes. The test role sees the up-to-date diff.
- All successful check runs require a code review. Medium or high risk, or a match in `securityGlobs`, also triggers security review. UI scope or a change to common UI or stylesheet extensions adds distinct UI, UX and accessibility reviews. These inspect source. Run browser and assistive technology checks separately.
- Independent jobs can run concurrently in different worktrees. Writers work in sequence. Automated reviewers receive the same candidate concurrently, without peer verdicts. The runner waits for every response, records outcomes in routing order and retries missing verdicts on the same tree and round. Manual replies and calls under token or dollar limits are serialized.
- A failed check or blocking finding can request one repair by default. After a repair, a person reapproves the new diff and the runner reruns checks. Exhaustion, no useful change or a failed review beyond the limit stops the job. A person can request another attempt.

### State and data

| Location | Purpose |
| --- | --- |
| `.fourline/config.json` | Team-selected check arrays, provider routing and path policy |
| `.fourline/context.md` | Shared project rules and architectural decisions |
| Git common directory under `fourline/jobs/ID/` | Private state, prompt, summaries, logs, patch and PR draft |
| Sibling directory `.fourline-<hash>/ID` | One Git worktree per job, separate from the application’s normal file tree |
| Git branch `fourline/ID` | Local implementation and reviewed commit |
| Git common directory under `fourline/board.html` | Local dashboard snapshot generated on request |

Run `fourline show ID` to see exact paths. Job JSON is the runner’s source of truth. Markdown files are exports, except that the operator may edit the final `pull-request.md` before publication. Review it for sensitive content and unintended mentions. Configuration and context are copied at creation. Use `fourline use` to change providers for an existing job.

The runner writes state through temporary files and atomic replacement. An exclusive lock file under `fourline/locks/` in the Git common directory prevents two local runner processes from mutating a job together. Each checkpoint records the staged Git tree. Before advancing, the runner verifies the expected branch, commit and index, checks for unstaged edits and untracked visible files, and rejects drift. Checks run against the approved tree. Ignored build outputs and external resources are outside that comparison. A worktree and a state update are separate operations. An interruption between them can require manual recovery.

## Design sources

- [How to Build a Software Factory with Claude Code, Qudrat Ullah, freeCodeCamp](https://www.freecodecamp.org/news/how-to-build-software-factory-with-claude-code/) informed the project context, focused roles, story and technical plan, and human decisions. Fourline combines discovery and triage in intake and adds a pre-execution decision.
- [Build a Better Software Factory with Claude Code, ZazenCodes](https://www.youtube.com/watch?v=RiaTyJ2POVo) informed issue intake, routing, retries, job isolation, persisted state and a dashboard. The video covers installation around 4:57, the first job around 7:26, parallel work around 14:30 and operating trade-offs around 27:54.
- Fourline uses a TypeScript CLI. It can start without GitHub, accept a manual response from any assistant and route roles between providers. The final human decision authorizes a local commit and any delivery selected for this job. [Automatic delivery](operations.md#automatic-github-delivery) is opt-in. The runner never deploys.

Further reading includes [Git worktrees](https://git-scm.com/docs/git-worktree), [Claude Code skills](https://code.claude.com/docs/en/skills) and [Codex skills](https://developers.openai.com/codex/skills/).
