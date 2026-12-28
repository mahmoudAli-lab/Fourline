# Contributing to Fourline

Small changes with reproducible tests make this tool easier to trust. Please describe the target behavior and any new dependency or permission in your pull request.

## Development

Use Python 3.10+ and Git 2.31+. Run the following commands at the repository root.

```sh
python -m unittest discover -v
python scripts/build.py
python dist/fourline.pyz demo
```

The tests create disposable Git repositories and simulate remote interfaces. No provider credentials or GitHub account are required. If you have an authorized account, run a separate smoke test in a disposable project before claiming live compatibility.

## Extending the runner

- To add a model provider, try the [command protocol](docs/providers.md#custom-commands-and-local-models) first. For a built-in adapter, register it in `project.py`, add request and parsing logic in `providers.py`, update doctor checks and add offline contract tests.
- To change a role, edit the corresponding file under `fourline/assets/roles/`. Keep its response contract consistent with `providers.parse` and `engine.advance`.
- For a new stack, add a small example configuration using real, noninteractive commands. Explain dependency preparation and whether the checks need network access.
- Preserve the approval boundaries, handle invalid responses explicitly, and test that the original application checkout stays unchanged.

Do not submit real customer source, tokens or local job logs. See [SECURITY.md](SECURITY.md) for private reporting.
