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

## Publishing a stable release

1. Confirm the CLI, plugin and marketplace versions match. Wait for the intended commit to pass CI on `main`. Build a clean checkout of that commit using Node.js 24.
2. Run the following in Bash on Linux. Keep the two spaces between the SHA-256 digest and the filename if you generate the checksum with another tool.

   ```sh
   npm ci
   npm test
   archive="$(npm pack --silent)"
   sha256sum "$archive" > SHA256SUMS.txt
   ```

3. Use **Releases → Draft a new release**. Target the tested commit, use a tag such as `v0.5.0` matching the package version, and attach the archive and `SHA256SUMS.txt`. Publish it as the latest stable release.
4. Open [Publish GitHub Package](https://github.com/mahmoudAli-lab/Fourline/actions/workflows/publish.yml) and choose **Run workflow** on `main`. Enter the exact release tag. The workflow tests the tagged source and compares the build with the download before publishing to GitHub Packages. Only the publish job has package write permission. It uses GitHub's built-in token.
5. Confirm the registry installation check passes and the package links back to Fourline. A retry verifies an already published version. Use a new version for changed bytes. Keep the README installation commands aligned with the release.

## Preparing public npm

The project manifest stays scoped for GitHub Packages. The public CLI is packaged as `fourline` from the exact published release. The packer checks its pinned SHA-256 before extraction and changes only the manifest and npm README. It never publishes. Keep credentials outside the checkout.

1. Compare the version and checksum in [pack-npm.mjs](pack-npm.mjs) with the [release assets](https://github.com/mahmoudAli-lab/Fourline/releases/tag/v0.5.0). For future releases update both pins, the npm README and these examples in review. Use Node 24, npm and tar.
2. In a clean checkout, run the commands below. If you already have the GitHub release tarball, pass its path after `npm run pack:npm --`. The test uses an ephemeral loopback registry and fresh npm cache. It never requests the public name.

   ```sh
   npm run pack:npm
   npm run test:npm
   npm publish ./fourline-0.5.0.tgz --access public --ignore-scripts --registry=https://registry.npmjs.org/ --dry-run
   ```

3. Sign in to the intended npm account and check the package owner and version availability. Stop if someone else owns the name. A registry lookup failure alone cannot establish ownership. For an authorized release only, repeat the publish command without `--dry-run` and complete npm verification.
4. Compare `npm view fourline@0.5.0 dist.integrity --registry=https://registry.npmjs.org/` with the local archive's SHA-512 integrity. Verify `latest` and run `npx fourline demo` in a fresh directory against public npm. Only then change the README trial command. Keep the GitHub download as a fallback.

## Extending the runner

- To add a model provider, try the [command protocol](docs/providers.md#custom-commands-and-local-models) first. For a built-in adapter, register it in `src/model.ts`, add request and parsing logic in `src/providers.ts`, update doctor checks and add offline contract tests.
- To change a role, edit the corresponding file under `assets/roles/`. Keep its response contract consistent with `providers.parse` and `engine.advance`.
- For a new stack, add a small example configuration using real, noninteractive commands. Explain dependency preparation and whether the checks need network access.
- Preserve the approval boundaries, handle invalid responses explicitly, and test that the original application checkout stays unchanged.

Do not submit real customer source, tokens or local job logs. See [SECURITY.md](SECURITY.md) for private reporting.

## Maintainer review

The [product and engineering review](docs/assessment.md) lists reproducible workflow findings, proposed code boundaries and acceptance tests. The optional [Docker integration tests](spec/docker.live.mjs) require an accessible Linux Docker daemon. Run them after building the CLI.

```sh
docker pull node:24-bookworm-slim
node --test spec/docker.live.mjs
```
