# Use Fourline with a Blood project

This walkthrough works with **Fourline 0.6.0 or later**. Fourline runs on Node.js and manages the Git worktree. Blood checks and tests the application. You can keep the application entirely in Blood.

Install Node.js 22.14 or newer, Git 2.31 or newer and the [Blood toolchain](https://blood-lang.org/). Make sure the same terminal can find both executables.

```sh
npm install --global --ignore-scripts fourline@0.7.0
fourline --version
blood --version
```

## 1. Start with a passing baseline

For an existing Blood repository, switch to its root, make sure your source is committed and run the two Blood commands below. For a fresh example, use the generated greeting project.

```sh
blood new hello
cd hello
git init -b main
git add .gitattributes .gitignore AGENTS.md package.blood main.blood
git commit -m "Initial Blood app"
blood check
blood test --engine vm
```

With Blood 0.0.30 the generated project has one test. Expect `executed=1 passed=1 failed=0`. The VM option lets this example run without Clang. Use the same backend as your CI when your project requires native execution.

## 2. Register the two checks

```sh
fourline init --profile custom
```

Edit **only the checks field** in `.fourline/config.json`. Use the following array as its value, keeping all other generated settings.

```json
[
  ["blood", "check"],
  ["blood", "test", "--engine", "vm"]
]
```

Add project rules to `.fourline/context.md` if needed. For example, require a test for every public behavior change. Run `fourline doctor` and check that it finds the expected Blood executable. Each job runs the checks from a fresh Git worktree, so make sure the required sources and manifest are tracked.

## 3. Change the greeting

```sh
fourline factory "Change the greeting to Hello, Fourline! and preserve the trailing newline. Update the test." --id greeting --include main.blood
```

For your own application, change the request and use repeated `--include` flags for the relevant tracked paths. The default provider is manual. At every manual stop, read the printed `prompt.md`, send it to an approved assistant and save just the response as `reply.txt` outside the repository. Run `fourline respond greeting ../reply.txt` if you saved it in the parent directory. For an installed and authenticated coding agent, add `--provider codex` or `--provider claude` to the initial factory command instead.

Use `fourline show greeting` to see the next step. Review each decision separately as it becomes available.

| Decision | What to verify | Command |
| --- | --- | --- |
| Story | The output includes the exact punctuation and trailing newline. | `fourline approve greeting story` |
| Plan | The change covers the function and its test. | `fourline approve greeting plan` |
| Checks | Inspect the actual patch and both Blood commands. | `fourline approve greeting checks` |
| Commit | The check log reports a passing test and the review passes. | `fourline approve greeting commit` |

If a repair changes the patch, inspect it again before approving the next run. Inspect the completed local branch from the original checkout.

```sh
git diff HEAD..fourline/greeting -- main.blood
fourline board --open
```

The example changes the string returned by `greet()` and its assertion to `"Hello, Fourline!\n"`. The commit stays on `fourline/greeting`. No remote or GitHub account is required.
