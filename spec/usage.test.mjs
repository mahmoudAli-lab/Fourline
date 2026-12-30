import assert from "node:assert/strict";
import test from "node:test";
import { parseCodex } from "../dist/providers.js";
import { readUsage, validateMeter } from "../dist/usage.js";
import { intake, offline, read, repo, write } from "./support.mjs";

const tokens = { input_tokens: 100, output_tokens: 20 };
function usage(p, ...args) {
  return JSON.parse(p.run("usage", ...args, "--json"));
}
const api = (text = JSON.stringify(intake)) => ({
  status: "completed",
  model: "model-a",
  usage: { ...tokens, input_tokens_details: { cached_tokens: 30 } },
  output: [{ type: "message", content: [{ type: "output_text", text }] }],
});
function metered(t, settings = {}) {
  const p = repo(t, {
    version: 2,
    provider: "openai",
    usage: {
      prices: { "openai/model-a": { input: 2, output: 10, cachedInput: 0.5 } },
      ...settings,
    },
  });
  p.env.OPENAI_MODEL = "model-a";
  p.env.OPENAI_API_KEY = "fixture-not-a-token";
  return p;
}

test("token caps pause before the next request and resume without repeating an accepted role", (t) => {
  const p = metered(t, { maxTokens: 120 });
  const calls = offline(p, { response: api() });
  p.create();
  assert.match(p.fail("run", "two"), /Token limit reached/);
  assert.equal(p.job().stage, "story");
  assert.equal(calls().length, 1);
  const { total, byRole } = usage(p, "two");
  assert.equal(total.estimatedUsd, 0.000355);
  assert.equal(total.totalTokens, 120);
  assert.equal(total.cachedInputTokens, 30);
  assert.equal(byRole[0].model, "model-a");
  assert.equal(JSON.parse(p.run("status", "--json"))[0].next, "fourline usage two");
  assert.match(p.fail("budget", "two", "--tokens", "100"), /higher/);
  p.run("budget", "two", "--tokens", "300");
  assert.equal(calls().length, 1);
  write(p.env.FIXTURE_DATA, { response: api("AC1. n equals two.") });
  assert.equal(p.advance("run").stage, "approve-story");
  assert.equal(calls().length, 2);
  assert.equal(usage(p).total.totalTokens, 240);
  assert.match(p.run("usage", "two"), /story \/ openai \/ model-a/);
  assert.doesNotMatch(JSON.stringify(usage(p)), /fixture-not-a-token|Change n|AC1/);
});

test("rejected and repeated replies are counted once each across a restart", (t) => {
  const p = metered(t, { maxUsd: 0.00035 });
  const calls = offline(p, { response: api("broken") });
  p.create();
  assert.match(p.fail("run", "two"), /JSON object/);
  assert.equal(p.job().stage, "intake");
  assert.equal(usage(p).total.calls, 1);
  assert.match(p.fail("run", "two"), /USD limit/);
  assert.equal(calls().length, 1);
  p.run("budget", "two", "--usd", "1");
  write(p.env.FIXTURE_DATA, { response: api() });
  p.run("use", "two", "manual", "--role", "story");
  p.run("run", "two");
  assert.equal(usage(p).total.calls, 2);
  assert.equal(usage(p).total.estimatedUsd, 0.00071);
  assert.equal(usage(p).byRole[0].calls, 2);
});

test("Claude reported cost wins, Anthropic cache tokens add to input and Codex hits stay included", (t) => {
  const p = repo(t, {
    version: 2,
    provider: "claude",
    roleProviders: { story: "codex" },
    usage: { prices: { claude: { input: 100, output: 100 }, codex: { input: 1, output: 2 } } },
  });
  const data = {
    claude: {
      result: JSON.stringify(intake),
      usage: { ...tokens, cache_read_input_tokens: 20, cache_creation_input_tokens: 10 },
      total_cost_usd: 0.5,
      modelUsage: { "m-1": {} },
    },
    codex: "A story",
    usage: { ...tokens, cached_input_tokens: 75 },
  };
  const calls = offline(p, data);
  p.create();
  p.advance("run");
  const { total, byRole } = usage(p);
  assert.equal(total.totalTokens, 270);
  assert.equal(total.cachedInputTokens, 95);
  assert.equal(total.cacheWriteTokens, 10);
  assert.equal(total.reportedUsd, 0.5);
  assert.equal(total.estimatedUsd, 0.00014);
  assert.equal(total.knownUsd, 0.50014);
  assert.equal(byRole[0].model, "m-1");
  assert.ok(calls().at(-1).args.includes("--json"));
  assert.doesNotMatch(p.run("status", "--json"), /m-1/);
});

test("missing rates and unknown metrics never silently authorize more capped calls", (t) => {
  const p = metered(t, { maxUsd: 1, prices: {} });
  const calls = offline(p, { response: api() });
  p.create();
  assert.match(p.fail("run", "two"), /USD rate/);
  assert.equal(calls().length, 0);
  p.configure({ provider: "codex", usage: { maxTokens: 1 } });
  write(p.env.FIXTURE_DATA, { codex: intake });
  p.create("missing");
  assert.match(p.fail("run", "missing"), /Incomplete token/);
  assert.equal(usage(p).total.unknownTokens, 1);
  assert.equal(usage(p).total.unknownCost, 1);
  p.fail("run", "missing");
  assert.equal(calls().length, 1);
  p.run("use", "missing", "manual");
  p.run("run", "missing");
  assert.equal(p.job("missing").waiting, "story");
  assert.doesNotMatch(read(p.file("job.json", "missing")), /fixture-not-a-token/);
});

test("unmetered manual responses, malformed limits and broken event streams", (t) => {
  const p = repo(t, { provider: "manual" });
  p.create();
  p.advance("run");
  p.respond(intake);
  assert.equal(usage(p).total.calls, 0);
  for (const m of [
    { maxUsd: -1 },
    { maxTokens: 0 },
    { maxTokens: 1.2 },
    { maxUSD: 1 },
    { prices: { claude: { input: 4 } } },
  ]) {
    assert.throws(() => validateMeter(m));
  }
  assert.throws(() => parseCodex('{"type":"turn.failed"}'));
  assert.throws(() =>
    parseCodex('{"type":"item.completed","item":{"type":"agent_message","text":"old"}}'),
  );
  assert.equal(readUsage({ usage: { input_tokens: -4 } }, true).input_tokens, undefined);
});

test("preflight failures cost nothing, but a truncated paid response still contributes to usage", (t) => {
  const p = repo(t, { version: 2, provider: "openai", usage: { maxTokens: 100 } });
  const calls = offline(p, { response: { ...api(), status: "incomplete" } });
  p.create();
  p.fail("run", "two");
  assert.equal(usage(p).total.calls, 0);
  p.env.OPENAI_MODEL = "model-a";
  p.env.OPENAI_API_KEY = "fixture-not-a-token";
  assert.match(p.fail("run", "two"), /did not complete/);
  assert.equal(usage(p).total.totalTokens, 120);
  p.fail("run", "two");
  assert.equal(calls().length, 1);
});
