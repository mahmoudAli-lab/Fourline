export const reserved = /^(con|aux|prn|nul|(?:lpt|com)[0-9])$/i;
export const providers = ["manual", "claude", "codex", "openai", "anthropic", "command"] as const;
export type Provider = (typeof providers)[number];
export const reviewers = ["review", "security", "accessibility", "ui", "ux"] as const;
export const roles = [
  "intake",
  "story",
  "plan",
  "backend",
  "frontend",
  "tests",
  "repair",
  ...reviewers,
] as const;
export type Role = (typeof roles)[number];
export type Reviewer = (typeof reviewers)[number];
export const gates = {
  "approve-story": "story",
  "approve-plan": "plan",
  "approve-checks": "checks",
  "approve-commit": "commit",
} as const;
export function pendingApproval(job: Job) {
  if (job.issueState || !Object.hasOwn(gates, job.stage)) return null;
  return gates[job.stage as keyof typeof gates];
}
export type Stage =
  | Role
  | keyof typeof gates
  | "checks"
  | "needs-info"
  | "declined"
  | "blocked"
  | "committed"
  | "superseded"
  | "published";
export interface Config {
  version: 1 | 2;
  provider: Provider;
  independentReview?: boolean;
  reviewModel?: string;
  roleProviders: Partial<Record<Role, Provider>>;
  command?: string[];
  usage?: import("./usage.js").Meter;
  visual?: import("./visual.js").VisualConfig;
  execution?: import("./isolation.js").Docker;
  checks: string[][];
  protected?: string[];
  protectExisting?: string[];
  securityGlobs?: string[];
  timeoutSeconds: number;
  maxRepairs: number;
  shareFailureOutput?: boolean;
  context: string;
}
export interface Output {
  summary: string;
  decision?: "accept" | "clarify" | "decline";
  area?: "backend" | "frontend" | "fullstack";
  risk?: "low" | "medium" | "high";
  verdict?: "pass" | "changes";
  planChanges?: string;
}
export interface Result {
  argv: string[];
  exit: number;
  seconds: number;
}
export interface LogEvent {
  at: string;
  action: string;
  approvalSource?: "cli" | "dashboard" | "policy" | "demo";
  policyId?: string;
  provider?: string;
  model?: string;
  requestedModel?: string;
  issueDigest?: string;
  passed?: boolean;
  commands?: Result[];
  seconds?: number;
  tree?: string;
  round?: number;
  target?: string;
  selected?: Provider;
  revision?: string;
  url?: string;
  input_tokens?: number;
  cached_input_tokens?: number;
  cache_write_tokens?: number;
  output_tokens?: number;
  total_cost_usd?: number;
  num_turns?: number;
}
export interface Job {
  version: 1 | 2;
  mode: "supervised" | "autonomous";
  policy?: import("./autonomy.js").Grant;
  visual?: import("./visual.js").VisualEvidence;
  id: string;
  request: string;
  include: string[];
  base: string;
  baseBranch: string;
  tree: string;
  worktree: string;
  branch: string;
  stage: Stage;
  round: number;
  created: string;
  updated: string;
  config: Config;
  ci?: import("./ci.js").Failure;
  issue?: number;
  origin?: string;
  issueDigest?: string;
  issueState?: "changed" | "closed" | "unavailable";
  revises?: string;
  replacedBy?: string;
  outputs: Partial<Record<Role, Output>>;
  history: LogEvent[];
  feedback: string[];
  findings: string[];
  checkSummary: Result[];
  reviewers: Reviewer[];
  touched?: string[];
  waiting?: Role;
  lastLog?: string;
  authorizedTree?: string;
  verifiedTree?: string;
  commit?: string;
  pr?: string;
  delivery?: {
    mode: "draft" | "merge";
    status: "pending" | "draft" | "checking" | "needs-human" | "merged";
    reason?: string;
  };
}
export interface Options {
  autonomous?: boolean;
  delivery?: "draft" | "merge";
  provider?: Provider;
  reviewer?: Provider;
  independentReview?: boolean;
  reviewModel?: string;
  include?: string[];
  issueDigest?: string;
  revises?: string;
  ci?: import("./ci.js").Failure;
  issue?: number;
  origin?: string;
}
export const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && !!x && !Array.isArray(x);
export function member<T extends string>(choices: readonly T[], x: unknown): x is T {
  return typeof x === "string" && choices.some((c) => c === x);
}
export function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
