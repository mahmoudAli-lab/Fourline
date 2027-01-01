import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { basename, join } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { asset, message, read, root, stat } from "./core.js";
import { brief } from "./dashboard.js";
import { deliver } from "./delivery.js";
import { operate } from "./engine.js";
import { isolationLabel } from "./isolation.js";
import { isObject, member, pendingApproval, requireThat, roles, type Job } from "./model.js";
import { jobId, Project } from "./project.js";
import { providerFor } from "./review.js";
import { paused } from "./usage.js";
import { visualNotice } from "./visual.js";
import { patch } from "./workspace.js";

function controls(job: Job) {
  const step = pendingApproval(job);
  if (job.mode !== "supervised" || job.issueState || job.waiting || paused(job)) return [];
  if (step) return ["approve", "feedback"];
  if (["blocked", "needs-info", "declined"].includes(job.stage) && !job.commit) return ["feedback"];
  if (member(roles, job.stage) || job.stage === "checks") return ["resume"];
  // Publication retries and stopped merges need separate inspection in the CLI.
  return [];
}

function snapshot(project: Project, job: Job) {
  const step = pendingApproval(job);
  const review = step === "checks" || step === "commit" || job.stage === "checks";
  const draft = join(project.files(job.id), "pull-request.md");
  // Read the same files the CLI presents, then check the staged patch under the job lock.
  const diff = review ? read(join(project.files(job.id), "changes.patch")) : "";
  const routes = roles.map((role) => ({ role, provider: providerFor(job, role) }));
  let body = "";
  if (step === "commit" && job.delivery) {
    const file = stat(draft);
    requireThat(file?.isFile() && file.size <= 1_000_000, "Inspect pull-request.md in the CLI.");
    body = read(draft);
  }
  return {
    ...brief(job, true),
    events: job.history.map(({ at, action, provider, approvalSource }) => ({
      at,
      action,
      provider,
      approvalSource,
    })),
    revision: createHash("sha256")
      .update(JSON.stringify([job, diff, body]))
      .digest("hex"),
    step,
    actions: controls(job),
    tree: job.tree,
    origin: job.origin,
    target: job.baseBranch,
    request: job.request,
    intake: job.outputs.intake?.summary,
    routes,
    adapter: routes.some((r) => r.provider === "command") ? job.config.command : undefined,
    visual: job.config.visual ? visualNotice(job) : undefined,
    isolation: job.config.execution ? isolationLabel(job.config.execution) : undefined,
    commands: job.config.checks,
    results: job.verifiedTree === job.tree ? job.checkSummary : [],
    findings: job.findings,
    reviewers: job.reviewers.map((role) => {
      const event = job.history.findLast((e) => e.action === role);
      if (event?.round !== job.round || event.tree !== job.tree) return { role };
      return { role, verdict: job.outputs[role]?.verdict, provider: event.provider };
    }),
    diff,
    body,
  };
}

type Action = {
  id: string;
  revision: string;
  action: string;
  step?: string;
  note?: string;
};

async function applyAction(project: Project, input: Action) {
  const current = await operate(project, input.id, {
    approvalSource: "dashboard",
    step: input.step,
    note: input.note,
    guard(job) {
      const current = snapshot(project, job);
      requireThat(
        current.revision === input.revision && current.actions.includes(input.action),
        "The job changed. Review the current decision before acting.",
      );
      if (input.action === "approve")
        requireThat(input.step === current.step, "The approval step changed.");
      if (
        current.diff ||
        input.step === "checks" ||
        input.step === "commit" ||
        job.stage === "checks"
      )
        requireThat(current.diff === patch(job, true), "The displayed patch differs from Git.");
    },
  });
  if (input.step === "commit") await deliver(project, current);
}

// Project checks use synchronous processes. Run outside the HTTP event loop so
// slow builds cannot stall updates for this or another selected job.
if (!isMainThread && workerData?.type === "fourline-dashboard-action") {
  applyAction(new Project(workerData.root), workerData.input).then(
    () => parentPort!.postMessage(null),
    (error) => parentPort!.postMessage(message(error)),
  );
}

function runAction(project: Project, input: Action) {
  return new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { type: "fourline-dashboard-action", root: project.root, input },
    });
    worker.once("error", reject);
    worker.once("message", (error) => (error ? reject(new Error(error)) : resolve()));
    worker.once("exit", () =>
      reject(new Error("Action interrupted. Inspect the job before retrying.")),
    );
  });
}

async function parseInput(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    requireThat((length += chunk.length) <= 64 * 1024, "Request too large.");
    chunks.push(chunk);
  }
  const input: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  requireThat(isObject(input) && typeof input.id === "string", "A job ID is required.");
  jobId(input.id);
  return input;
}

function parseAction(input: Record<string, unknown>): Action {
  const { action, revision, step, note } = input;
  requireThat(
    typeof action === "string" &&
      ["approve", "feedback", "resume"].includes(action) &&
      typeof revision === "string" &&
      /^[a-f0-9]{64}$/.test(revision) &&
      (action === "approve" ? typeof step === "string" && step.length > 0 : step === undefined) &&
      (action === "feedback"
        ? typeof note === "string" && note.trim() && note.length <= 8000
        : note === undefined),
    "Invalid dashboard action.",
  );
  return {
    id: String(input.id),
    revision,
    action,
    step: step as string | undefined,
    note: note as string | undefined,
  };
}

export async function startLive(project: Project) {
  const secret = randomBytes(32).toString("hex");
  const shell = asset("live.html").replace(
    "__LOGO__",
    readFileSync(join(root, "assets", "fourline.png")).toString("base64"),
  );
  const listeners = new Set<ServerResponse>();
  const running = new Set<string>();
  let origin = "",
    host = "",
    last = "";

  function broadcast() {
    if (!listeners.size) return;
    let payload: string;
    try {
      const jobs = project.list().map((job) => ({
        id: job.id,
        title: job.request.split(/\r?\n/)[0].slice(0, 140),
        updated: job.updated,
        stage: job.stage,
        waiting: job.waiting,
        issueState: job.issueState,
        running: running.has(job.id) || !!stat(project.lock(job.id)),
      }));
      payload = JSON.stringify({ project: basename(project.root), jobs });
    } catch {
      payload = JSON.stringify({ error: "Could not read the queue. Inspect fourline status." });
    }
    if (payload === last) return;
    last = payload;
    for (const client of listeners) {
      if (!client.write("data: " + payload + "\n\n") && client.writableLength > 4_000_000)
        client.destroy();
    }
  }

  const server = createServer(async (req, res) => {
    const respond = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    if (
      req.headers.host !== host ||
      (req.headers.origin !== undefined && req.headers.origin !== origin)
    )
      return respond(403, "Invalid origin.");
    if (req.method === "GET" && req.url === "/") {
      const nonce = randomBytes(16).toString("hex");
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'nonce-" +
          nonce +
          "'; style-src 'nonce-" +
          nonce +
          "'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      });
      return res.end(shell.replaceAll("__NONCE__", nonce));
    }
    if (req.headers.authorization !== "Bearer " + secret) return respond(401, "Session expired.");
    if (req.method === "GET" && req.url === "/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      listeners.add(res);
      res.on("close", () => {
        listeners.delete(res);
        if (!listeners.size) last = "";
      });
      if (last) res.write("data: " + last + "\n\n");
      broadcast();
      return;
    }
    if (req.method !== "POST" || (req.url !== "/job" && req.url !== "/action"))
      return respond(404, "Unknown endpoint.");
    if (req.headers.origin !== origin || req.headers["content-type"] !== "application/json")
      return respond(403, "Use a same-origin JSON request.");
    try {
      const input = await parseInput(req);
      if (req.url === "/job")
        return respond(200, snapshot(project, project.read(String(input.id))));
      const action = parseAction(input);
      if (running.has(action.id)) return respond(409, "This job is already running.");
      running.add(action.id);
      broadcast();
      try {
        await runAction(project, action);
        respond(200, { ok: true });
      } catch (error) {
        respond(409, message(error).slice(0, 800));
      } finally {
        running.delete(action.id);
        broadcast();
      }
    } catch (error) {
      respond(400, message(error).slice(0, 400));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  requireThat(address && typeof address !== "string", "Cannot start live dashboard.");
  host = "127.0.0.1:" + address.port;
  origin = "http://" + host;
  const timer = setInterval(broadcast, 1000);
  server.on("close", () => clearInterval(timer));
  return { server, url: origin + "/#" + secret };
}

export async function live(project: Project, open: boolean): Promise<void> {
  const { url } = await startLive(project);
  console.log("Private local dashboard. Keep this link secret. Press Ctrl+C to stop.\n" + url);
  if (open) {
    const cmd =
      process.platform === "win32"
        ? "explorer.exe"
        : process.platform === "darwin"
          ? "open"
          : "xdg-open";
    const child = spawn(cmd, [url], { stdio: "ignore", detached: true, shell: false });
    child.once("error", () => console.error("Open the private link above in your browser."));
    child.unref();
  }
}
