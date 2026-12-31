import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { publicManifest } from "../pack-npm.mjs";

const source = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("the public CLI and GitHub package keep separate identities and the same executable", () => {
  const pkg = publicManifest(source);
  assert.equal(source.name, "@mahmoudali-lab/fourline");
  assert.equal(pkg.name, "fourline");
  assert.equal(pkg.version, source.version);
  assert.equal(pkg.description, source.description);
  assert.deepEqual(pkg.bin, { fourline: "./dist/cli.js" });
  assert.equal(pkg.scripts, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.type, "module");
  assert.deepEqual(pkg.publishConfig, {
    registry: "https://registry.npmjs.org/",
    access: "public",
  });
  assert.match(readFileSync(new URL("../NPM.md", import.meta.url), "utf8"), /npx fourline demo/);
});

test("repackaging stops on a package, version, runtime or dependency mismatch", () => {
  for (const edit of [
    { name: "another-cli" },
    { version: "0.0.0-invalid" },
    { bin: {} },
    { type: "commonjs" },
    { dependencies: { helper: "1.0.0" } },
  ]) {
    assert.throws(() => publicManifest({ ...source, ...edit }), /Unexpected Fourline/);
  }
});
