import { providerFor } from "./review.js";
import { clean, locked, now } from "./core.js";
import { isObject, member, requireThat, roles, type Job, type LogEvent } from "./model.js";
import type { Project } from "./project.js";

interface Rate {
  input: number;
  output: number;
  cachedInput?: number;
  cacheWrite?: number;
}
export interface Meter {
  maxTokens?: number;
  maxUsd?: number;
  prices?: Record<string, Rate>;
}
export type Usage = Pick<
  LogEvent,
  | "input_tokens"
  | "output_tokens"
  | "total_cost_usd"
  | "num_turns"
  | "model"
  | "requestedModel"
  | "cached_input_tokens"
  | "cache_write_tokens"
>;
const amount = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1e9;
const count = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const usd = (n: number) => Number(n.toFixed(12));

export function validateMeter(m: unknown) {
  if (m === undefined) return;
  requireThat(
    isObject(m) && Object.keys(m).every((k) => ["maxTokens", "maxUsd", "prices"].includes(k)),
    "Invalid usage settings.",
  );
  if (m.maxTokens !== undefined)
    requireThat(count(m.maxTokens) && m.maxTokens > 0, "maxTokens must be a positive integer.");
  if (m.maxUsd !== undefined)
    requireThat(
      amount(m.maxUsd) && m.maxUsd >= 0.000001,
      "maxUsd must be a positive USD amount of at least 0.000001.",
    );
  if (m.prices === undefined) return;
  requireThat(isObject(m.prices), "usage.prices must be an object.");
  for (const [name, r] of Object.entries(m.prices)) {
    requireThat(
      /^(openai|anthropic|codex|claude)(?:\/[a-zA-Z0-9._:/-]+)?$/.test(name) &&
        isObject(r) &&
        amount(r.input) &&
        amount(r.output) &&
        Object.entries(r).every(
          ([key, v]) => ["input", "output", "cachedInput", "cacheWrite"].includes(key) && amount(v),
        ),
      "Invalid usage price for " + name + ". Specify input and output USD per million tokens.",
    );
  }
}

// OpenAI includes cache hits in the input count. Anthropic reports cache
// reads and writes in separate buckets, alongside uncached input.
export function readUsage(result: Record<string, unknown>, anthropic: boolean): Usage {
  const u: Usage = {};
  if (typeof result.model === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(result.model))
    u.model = result.model;
  const data = result.usage;
  if (!isObject(data)) return u;
  const detail = isObject(data.input_tokens_details) ? data.input_tokens_details : {};
  const hit = anthropic
    ? (data.cache_read_input_tokens ?? 0)
    : (data.cached_input_tokens ?? detail.cached_tokens ?? 0);
  const write = anthropic ? (data.cache_creation_input_tokens ?? 0) : 0;
  if (count(data.output_tokens)) u.output_tokens = data.output_tokens;
  if (count(data.input_tokens) && count(hit) && count(write)) {
    const total = data.input_tokens + (anthropic ? hit + write : 0);
    if (count(total) && total >= hit + write) {
      u.input_tokens = total;
      if (hit) u.cached_input_tokens = hit;
      if (write) u.cache_write_tokens = write;
    }
  }
  return u;
}

function totals() {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
    reportedUsd: 0,
    estimatedUsd: 0,
    knownUsd: 0,
    unknownTokens: 0,
    unknownCost: 0,
  };
}
function include(t: ReturnType<typeof totals>, e: LogEvent, prices?: Meter["prices"]) {
  const input = e.input_tokens,
    output = e.output_tokens,
    hits = e.cached_input_tokens ?? 0,
    writes = e.cache_write_tokens ?? 0;
  t.calls++;
  t.inputTokens += input ?? 0;
  t.outputTokens += output ?? 0;
  t.cachedInputTokens += hits;
  t.cacheWriteTokens += writes;
  t.totalTokens = t.inputTokens + t.outputTokens;
  const known = count(input) && count(output);
  if (!known) t.unknownTokens++;
  const rate =
    (e.model && prices?.[e.provider + "/" + e.model]) ||
    (e.requestedModel && prices?.[e.provider + "/" + e.requestedModel]) ||
    prices?.[e.provider!];
  if (amount(e.total_cost_usd)) t.reportedUsd = usd(t.reportedUsd + e.total_cost_usd);
  else if (known && rate) {
    const cost =
      (input - hits - writes) * rate.input +
      output * rate.output +
      hits * (rate.cachedInput ?? rate.input) +
      writes * (rate.cacheWrite ?? rate.input);
    t.estimatedUsd = usd(t.estimatedUsd + cost / 1e6);
  } else t.unknownCost++;
  t.knownUsd = usd(t.estimatedUsd + t.reportedUsd);
}

export function usageFor(jobs: Job[]) {
  const total = totals();
  const byRole = new Map<
    string,
    ReturnType<typeof totals> & { role: string; provider: string; model?: string }
  >();
  for (const job of jobs)
    for (const e of job.history) {
      const role = e.action === "provider-attempt" ? e.target : e.action;
      if (!member(roles, role) || !e.provider || ["manual", "demo"].includes(e.provider)) continue;
      const key = JSON.stringify([role, e.provider, e.model]);
      const entry = byRole.get(key) ?? { role, provider: e.provider, model: e.model, ...totals() };
      byRole.set(key, entry);
      include(entry, e, job.config.usage?.prices);
      include(total, e, job.config.usage?.prices);
    }
  return { total, byRole: [...byRole.values()] };
}
export function budgetStatus(job: Job, t = usageFor([job]).total) {
  const { maxTokens, maxUsd } = job.config.usage ?? {};
  let reason: string | undefined;
  if (maxTokens !== undefined && (t.unknownTokens || t.totalTokens >= maxTokens))
    reason = t.unknownTokens ? "Incomplete token counts" : "Token limit reached";
  if (maxUsd !== undefined && (t.unknownCost || t.knownUsd >= maxUsd))
    reason = t.unknownCost ? "Incomplete cost data" : "USD limit reached";
  return { maxTokens, maxUsd, reason };
}
export function paused(job: Job) {
  return member(roles, job.stage) && providerFor(job, job.stage) !== "manual"
    ? budgetStatus(job).reason
    : undefined;
}
export function checkBudget(job: Job, provider: string, model?: string) {
  const { reason, maxUsd, maxTokens } = budgetStatus(job);
  requireThat(!reason, reason + ". Automatic calls paused. Inspect fourline usage " + job.id + ".");
  if (provider === "command")
    requireThat(
      !maxUsd && !maxTokens,
      "Custom commands do not report usage. Choose a metered provider or manual mode.",
    );
  const rates = job.config.usage?.prices;
  if (maxUsd && provider !== "claude")
    requireThat(
      rates?.[provider] || (provider !== "codex" && model && rates?.[provider + "/" + model]),
      "Configure the USD rate for " + provider + " before using a dollar budget.",
    );
}
export function raiseBudget(project: Project, id: string, tokens?: number, dollars?: number) {
  return locked(project.lock(id), () => {
    const job = project.read(id),
      m = (job.config.usage ??= {});
    requireThat(
      job.mode === "supervised",
      "Autonomous job budgets are fixed by the approved policy.",
    );
    requireThat(tokens !== undefined || dollars !== undefined, "Provide --tokens or --usd.");
    if (tokens !== undefined) {
      requireThat(tokens > (m.maxTokens ?? 0), "Set a higher token limit.");
      m.maxTokens = tokens;
    }
    if (dollars !== undefined) {
      requireThat(dollars > (m.maxUsd ?? 0), "Set a higher dollar limit.");
      m.maxUsd = dollars;
    }
    validateMeter(m);
    job.version = job.config.version = 2;
    job.history.push({
      action: "budget-updated",
      at: now(),
      target: JSON.stringify({ maxTokens: m.maxTokens, maxUsd: m.maxUsd }),
    });
    project.save(job);
    return job;
  });
}
export function usageReport(jobs: Job[]) {
  return {
    ...usageFor(jobs),
    jobs: jobs.map((job) => {
      const { total } = usageFor([job]);
      return { id: job.id, ...total, budget: budgetStatus(job, total) };
    }),
  };
}
export function usageText(report: ReturnType<typeof usageReport>) {
  const line = (t: ReturnType<typeof totals>) =>
    t.calls +
    " calls · " +
    t.inputTokens +
    " in / " +
    t.outputTokens +
    " out · " +
    t.totalTokens +
    " tokens · $" +
    t.reportedUsd +
    " reported + $" +
    t.estimatedUsd +
    " estimated" +
    (t.unknownTokens ? " · missing token counts for " + t.unknownTokens : "") +
    (t.unknownCost ? " · unknown cost for " + t.unknownCost : "");
  return clean(
    [
      "Automatic provider usage · USD",
      "Total  " + line(report.total),
      ...report.jobs.map(
        (j) =>
          j.id +
          "  " +
          line(j) +
          (j.budget.maxTokens ? " · limit " + j.budget.maxTokens + " tokens" : "") +
          (j.budget.maxUsd ? " · limit $" + j.budget.maxUsd : "") +
          (j.budget.reason ? " · " + j.budget.reason : ""),
      ),
      ...report.byRole.map(
        (r) => [r.role, r.provider, r.model].filter(Boolean).join(" / ") + "  " + line(r),
      ),
    ].join("\n"),
  );
}
