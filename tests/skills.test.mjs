// Public skill pack checks. Run with node --test tests/skills.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(join(root, path), 'utf8');
const skills = readdirSync(join(root, 'skills')).sort();
const expected = ['fourline', ...['adr', 'analyst', 'architect', 'backend', 'devops',
  'frontend', 'handoff', 'product-owner', 'qa', 'review', 'security'].map(s => 'fourline-' + s)];

test('the marketplace, plugin and runner advertise the same release', () => {
  const market = JSON.parse(read('.claude-plugin/marketplace.json'));
  const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
  assert.equal(market.name, 'fourline-tools');
  assert.equal(market.plugins[0].name, plugin.name);
  assert.equal(market.plugins[0].source, './');
  assert.equal(plugin.name, 'fourline');
  assert.equal(plugin.version, read('pyproject.toml').match(/^version = "([^"]+)"/m)[1]);
  assert.match(read('fourline/__init__.py'), new RegExp(plugin.version.replaceAll('.', '\\.')));
  assert.deepEqual(skills, expected);
});

test('each standalone guide has valid metadata and needs no bundled scripts', () => {
  for (const name of skills) {
    const dir = join(root, 'skills', name);
    assert.ok(lstatSync(dir).isDirectory());
    assert.deepEqual(readdirSync(dir), ['SKILL.md']);
    assert.ok(lstatSync(join(dir, 'SKILL.md')).isFile());
    const body = read('skills/' + name + '/SKILL.md').replace(/\r\n/g, '\n');
    const header = body.match(/^---\nname: ([a-z0-9-]+)\ndescription: ([^\n]+)\n---\n/);
    assert.ok(header, name);
    assert.equal(header[1], name);
    assert.ok(header[2].length >= 40 && header[2].length <= 1024);
    assert.doesNotMatch(header[2], /:\s| #/);
    assert.doesNotMatch(body, /TODO|\{\{|\b(?:pip|python3?|npx|npm) (?:install|run|-m|skills)\b/i);
    assert.ok(read('docs/skills.md').includes('../skills/' + name + '/SKILL.md'), name);
  }
});

test('the default flow is independent and covers the four human decisions', () => {
  const body = read('skills/fourline/SKILL.md');
  const [guided, runner] = body.split('## Runner mode');
  assert.match(guided, /Start in \*\*guided mode\*\*/);
  for (const [index, title] of ['Story', 'Plan', 'Checks', 'Commit'].entries()) {
    assert.ok(guided.includes((index + 1) + '. **' + title + '**'));
  }
  assert.doesNotMatch(guided, /\bfourline (init|new|show|status|run|approve)\b|\.pyz\b/i);
  assert.match(runner, /fourline status/);
});

if (process.env.FOURLINE_INSTALL_TEST) {
  test('the installer copied every guide into both agent layouts', () => {
    for (const host of ['.agents', '.claude']) {
      for (const name of skills) {
        const path = join(process.env.FOURLINE_INSTALL_TEST, host, 'skills', name, 'SKILL.md');
        assert.equal(readFileSync(path, 'utf8'), read('skills/' + name + '/SKILL.md'));
      }
    }
  });
}
