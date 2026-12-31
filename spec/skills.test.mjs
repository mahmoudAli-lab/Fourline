// Public skill pack checks. Run with node --test spec/skills.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, lstatSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const skills = readdirSync(join(root, "skills")).sort();
const expected = [
  "fourline",
  ...[
    "adr",
    "analyst",
    "architect",
    "backend",
    "devops",
    "frontend",
    "handoff",
    "product-owner",
    "qa",
    "review",
    "security",
  ].map((s) => "fourline-" + s),
];

test("the marketplace, plugin and runner advertise the same release", () => {
  const market = JSON.parse(read(".claude-plugin/marketplace.json"));
  const plugin = JSON.parse(read(".claude-plugin/plugin.json"));
  assert.equal(market.name, "fourline-tools");
  assert.equal(market.plugins[0].name, plugin.name);
  assert.equal(market.plugins[0].source, "./");
  assert.equal(plugin.name, "fourline");
  const pkg = JSON.parse(read("package.json"));
  assert.equal(plugin.version, pkg.version);
  assert.equal(pkg.version, JSON.parse(read("package-lock.json")).version);
  assert.equal(pkg.bin.fourline, "./dist/cli.js");
  assert.deepEqual(skills, expected);
});

test("each standalone guide has valid metadata and needs no bundled scripts", () => {
  for (const name of skills) {
    const dir = join(root, "skills", name);
    assert.ok(lstatSync(dir).isDirectory());
    assert.deepEqual(readdirSync(dir), ["SKILL.md"]);
    assert.ok(lstatSync(join(dir, "SKILL.md")).isFile());
    const body = read("skills/" + name + "/SKILL.md").replace(/\r\n/g, "\n");
    const header = body.match(/^---\nname: ([a-z0-9-]+)\ndescription: ([^\n]+)\n---\n/);
    assert.ok(header, name);
    assert.equal(header[1], name);
    assert.ok(header[2].length >= 40 && header[2].length <= 1024);
    assert.doesNotMatch(header[2], /:\s| #/);
    assert.doesNotMatch(body, /TODO|\{\{|\b(?:pip|python3?|npx|npm) (?:install|run|-m|skills)\b/i);
    assert.ok(read("docs/skills.md").includes("../skills/" + name + "/SKILL.md"), name);
  }
});

function checkCatalogLinks(markdown) {
  const catalog = new URL("../docs/skills.md", import.meta.url);
  for (const [, target] of markdown.matchAll(/\[[^\]\n]*\]\(<?([^\s)>]+)>?(?:\s+"[^"]*")?\)/g)) {
    if (/^(?:[a-z][\w+.-]*:|\/|#)/i.test(target)) continue;
    const file = new URL(target, catalog);
    file.hash = "";
    file.search = "";
    assert.ok(existsSync(file), `docs/skills.md links to a missing path: ${target}`);
  }
}

test("relative links in the skill catalog resolve offline", () => {
  checkCatalogLinks(read("docs/skills.md"));
  checkCatalogLinks("[local](quickstart.md#setup) [anchor](#catalog) [web](https://example.invalid)");
  assert.throws(
    () => checkCatalogLinks("[missing](../examples/missing-guide.md#setup)"),
    /missing path: \.\.\/examples\/missing-guide\.md/,
  );
});

test("the default flow is independent and covers the four human decisions", () => {
  const body = read("skills/fourline/SKILL.md");
  const [guided, runner] = body.split("## Runner mode");
  assert.match(guided, /Start in \*\*guided mode\*\*/);
  for (const [index, title] of ["Story", "Plan", "Checks", "Commit"].entries()) {
    assert.ok(guided.includes(index + 1 + ". **" + title + "**"));
  }
  assert.doesNotMatch(guided, /\bfourline (init|new|show|status|run|approve)\b|\.pyz\b/i);
  assert.match(runner, /fourline status/);
});

if (process.env.FOURLINE_INSTALL_TEST) {
  test("the installer copied every guide into both agent layouts", () => {
    for (const host of [".agents", ".claude"]) {
      for (const name of skills) {
        const path = join(process.env.FOURLINE_INSTALL_TEST, host, "skills", name, "SKILL.md");
        assert.equal(readFileSync(path, "utf8"), read("skills/" + name + "/SKILL.md"));
      }
    }
  });
}

test("the checkout has no legacy runner files", () => {
  const skip = new Set(["node_modules", ".git"]);
  function inspect(folder) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      if (entry.isDirectory()) inspect(join(folder, entry.name));
      else
        assert.doesNotMatch(
          entry.name,
          /^(?:pyproject\.toml|poetry\.lock|requirements\.txt|.*\.(?:py[ciwz]?|whl))$/i,
        );
    }
  }
  inspect(root);
});
