import {
  member,
  requireThat,
  reviewers,
  type Config,
  type Job,
  type LogEvent,
  type Provider,
  type Role,
} from "./model.js";

export const writers = ["backend", "frontend", "tests", "repair"] as const;
// Preserve existing specialist routes, including strict cross-family configurations.
const route = (cfg: Config, role: Role) =>
  cfg.roleProviders[role] ??
  (role === "ui" || role === "ux" ? cfg.roleProviders.accessibility : undefined) ??
  cfg.provider;
export const providerFor = (job: Job, role: Role) => route(job.config, role);
const isApi = (p?: string) => p === "openai" || p === "anthropic";
function family(p?: string) {
  if (p === "claude" || p === "anthropic") return "anthropic";
  if (p === "codex" || p === "openai") return "openai";
  throw new Error(
    "Independent review needs identifiable AI writers and reviewers. Manual and command routes cannot verify a model.",
  );
}
function different(a: string, b: string) {
  return a.trim().toLowerCase() !== b.trim().toLowerCase();
}

export function validateReview(cfg: Config, history: LogEvent[] = []) {
  requireThat(
    cfg.independentReview === undefined || typeof cfg.independentReview === "boolean",
    "independentReview must be true or false.",
  );
  if (cfg.reviewModel !== undefined)
    requireThat(
      cfg.independentReview &&
        typeof cfg.reviewModel === "string" &&
        /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(cfg.reviewModel),
      "Set independentReview to true and provide a valid reviewModel ID.",
    );
  if (!cfg.independentReview) return;

  // Include all possible repair routes as well as writers from before a provider switch.
  const authors = new Set<string | undefined>(writers.map((role) => route(cfg, role)));
  for (const e of history) if (member(writers, e.action)) authors.add(e.provider);
  for (const role of reviewers) {
    const reviewer = route(cfg, role);
    if (cfg.reviewModel)
      requireThat(
        isApi(reviewer),
        "A pinned review model requires direct API routes for every reviewer.",
      );
    for (const author of authors) {
      if (family(author) === family(reviewer))
        requireThat(
          cfg.reviewModel && isApi(author) && author === reviewer,
          "Independent review requires another model family for " +
            role +
            ". Use --reviewer with a different family or pin a second model on the same direct API.",
        );
    }
  }
}

export function checkRequestedModels(cfg: Config) {
  if (!cfg.reviewModel) return;
  for (const role of writers) {
    const provider = route(cfg, role);
    const model = process.env[provider.toUpperCase() + "_MODEL"];
    if (isApi(provider) && model)
      requireThat(
        different(model, cfg.reviewModel),
        "The review model must differ from the writer model.",
      );
  }
}

export function checkIdentity(job: Job, role: Role, provider: string, model?: string) {
  if (!job.config.independentReview || !(member(writers, role) || member(reviewers, role))) return;
  const reviewer = family(provider);
  if (isApi(provider))
    requireThat(model?.trim(), "Independent review requires the API to report the model it used.");
  if (!member(reviewers, role)) return;
  const authors = job.history.filter((e) => member(writers, e.action));
  requireThat(authors.length, "Missing writer evidence for independent review.");
  for (const author of authors) {
    if (family(author.provider) === reviewer) {
      requireThat(
        isApi(provider) &&
          author.provider === provider &&
          job.config.reviewModel &&
          author.model &&
          model,
        "Independent review could not establish distinct models.",
      );
    }
    if (author.model && model)
      requireThat(
        different(author.model, model),
        "The reviewer used the same model as a writer. Choose a different model.",
      );
  }
}

// The recorded model belongs to the actual invocation, even after a later route change.
export function checkReviewEvidence(job: Job) {
  if (!job.config.independentReview) return;
  for (const role of job.reviewers) {
    const event = job.history.findLast((e) => e.action === role);
    requireThat(
      event?.passed && event.provider && event.tree === job.tree && event.round === job.round,
      "Missing independent " + role + " evidence for the current tree and round.",
    );
    checkIdentity(job, role, event.provider, event.model);
  }
}
