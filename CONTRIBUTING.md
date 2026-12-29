# Contributing to Fourline

Small changes with reproducible tests make this tool easier to trust. Please describe the target behavior and any new dependency or permission in your pull request.

## Development

For a guide change, edit the matching folder in `skills/` and update [the catalog](docs/skills.md). Keep guides usable individually and verify that the default flow never calls the runner. Run `node --test spec/skills.test.mjs` at the repository root. If Claude Code is available, also run `claude plugin validate .`. Rehearse a small task with a missing approval and a failing check.

For the optional runner, use Node.js 22.14+ with npm and Git 2.31+. Run the following commands at the repository root.

```sh
npm ci
npm test
npm run demo
npm pack
```

Run `npm run test:browser` with Chrome or Chromium available to verify the sample dashboard at three viewport widths. Set `CHROME_BIN` to a custom browser executable if needed.

The tests create disposable Git repositories and simulate remote interfaces. No provider credentials or GitHub account are required. If you have an authorized account, run a separate smoke test in a disposable project before claiming live compatibility.

## Extending the runner

- To add a model provider, try the [command protocol](docs/providers.md#custom-commands-and-local-models) first. For a built-in adapter, register it in `src/model.ts`, add request and parsing logic in `src/providers.ts`, update doctor checks and add offline contract tests.
- To change a role, edit the corresponding file under `assets/roles/`. Keep its response contract consistent with `providers.parse` and `engine.advance`.
- For a new stack, add a small example configuration using real, noninteractive commands. Explain dependency preparation and whether the checks need network access.
- Preserve the approval boundaries, handle invalid responses explicitly, and test that the original application checkout stays unchanged.

Do not submit real customer source, tokens or local job logs. See [SECURITY.md](SECURITY.md) for private reporting.
