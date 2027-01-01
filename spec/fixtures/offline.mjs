// Preload only in the adapter tests. Exercise normal CLI parsing, Git, worktrees
// and persistence, replacing just the external services at their process boundary.
import childProcess from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";

const trace = (record) => appendFileSync(process.env.FIXTURE_TRACE, JSON.stringify(record) + "\n");
const data = JSON.parse(readFileSync(process.env.FIXTURE_DATA, "utf8"));
let issueReads = 0;
let ready = false;
let merged = false;
const roleOf = (prompt) => prompt.match(/Fourline role: (\w+)/)?.[1];
const codex = (raw) =>
  result(
    [
      { type: "thread.started" },
      { type: "item.completed", item: { type: "agent_message", text: raw } },
      { type: "turn.completed", usage: data.usage },
    ]
      .map((e) => JSON.stringify(e))
      .join("\n"),
  );
const spawnSync = childProcess.spawnSync;
const result = (stdout) => ({ stdout, stderr: "", status: 0, signal: null });

childProcess.spawnSync = (file, args, options) => {
  const cmd = basename(file)
    .toLowerCase()
    .replace(/\.exe$/, "");
  if (cmd === "git") {
    if (args.includes("ls-remote") && data.remoteBase) {
      trace({ cmd: "ls-remote", args });
      const ref = args.at(-1);
      const sha = ref.startsWith("refs/heads/fourline/") ? data.remoteHead : data.remoteBase;
      return result(sha ? sha + "\t" + ref : "");
    }
    if (!args.includes("push")) return spawnSync(file, args, options);
    trace({ cmd: "push", args });
    data.remoteHead = data.afterPushHead ?? args.at(-1).split(":")[0];
    if (data.afterPushBase) data.remoteBase = data.afterPushBase;
    return result("");
  }
  if (cmd === "node") return spawnSync(file, args, options);
  const { cwd, env, input } = options;
  trace({ cmd, args, cwd, input, host: env?.GH_HOST, disabled: env?.GH_PROMPT_DISABLED });
  if (cmd === "docker") {
    if (args[0] === "image") return result("sha256:" + "a".repeat(64));
    if (args[0] === "run") {
      const folder = args[args.indexOf("--mount") + 1].split(",")[1].slice(4);
      const source = readFileSync(folder + "/app.mjs", "utf8");
      trace({ cmd: "snapshot", folder, source });
    }
    if (args.includes(data.dockerFail))
      return { ...result(""), status: 1, stderr: "simulated Docker failure" };
    return result("");
  }
  if (cmd === "gh") {
    const key = args.slice(0, 2).join(" ");
    if (key === "run view")
      return result(args.includes("--log-failed") ? data.failedLog : JSON.stringify(data.run));
    if (key === "issue list") return result(JSON.stringify([data.issue]));
    if (key === "issue view") {
      if (data.ghError) return { stdout: "", stderr: "Issue unavailable", status: 1, signal: null };
      return result(JSON.stringify(data.issues?.[issueReads++] ?? data.issue));
    }
    if (key === "pr list") return result(JSON.stringify(data.existing ?? []));
    if (key === "pr create") {
      if (data.createError)
        return { ...result(""), status: 1, stderr: "Lost connection after push" };
      return result(data.url);
    }
    if (key === "pr ready") {
      ready = true;
      return result("");
    }
    if (key === "pr merge") {
      if (data.mergeDenied)
        return { ...result(""), status: 1, stderr: "Branch policy refused merge" };
      merged = !data.unconfirmed;
      return result("");
    }
    if (key === "pr view" && data.pull) {
      const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).stdout.trim();
      return result(
        JSON.stringify({
          url: data.url,
          state: merged ? "MERGED" : "OPEN",
          isDraft: !ready,
          isCrossRepository: false,
          baseRefName: "main",
          headRefName: "fourline/two",
          baseRefOid: data.remoteBase,
          headRefOid: head,
          reviewDecision: "",
          mergeStateStatus: "CLEAN",
          statusCheckRollup: [
            { __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" },
          ],
          ...data.pull,
        }),
      );
    }
  }
  if (data.replies && (cmd === "claude" || cmd === "codex")) {
    const value = data.replies[roleOf(input)];
    const raw = typeof value === "string" ? value : JSON.stringify(value);
    return cmd === "claude"
      ? result(JSON.stringify({ result: raw, usage: data.usage }))
      : codex(raw);
  }
  if (cmd === "claude") return result(JSON.stringify(data.claude));
  if (cmd === "codex") return codex(JSON.stringify(data.codex));
  throw Error("Unexpected external command in offline test: " + cmd);
};
// Keep real command adapters asynchronous. Intercept only the two external model CLIs.
const execFile = childProcess.execFile;
childProcess.execFile = (file, args, options, done) => {
  if (!/^(claude|codex)(\.exe)?$/i.test(basename(file))) return execFile(file, args, options, done);
  return {
    stdin: {
      on() {
        return this;
      },
      end(input) {
        const response = childProcess.spawnSync(file, args, { ...options, input });
        queueMicrotask(() => done(null, response.stdout, response.stderr));
      },
    },
  };
};
syncBuiltinESMExports();

globalThis.fetch = async (url, options) => {
  trace({
    cmd: "fetch",
    url: String(url),
    method: options.method,
    redirect: options.redirect,
    headers: Object.fromEntries(new Headers(options.headers)),
    body: JSON.parse(options.body),
  });
  if (data.replies) {
    const body = JSON.parse(options.body),
      role = roleOf(body.input ?? body.messages[0].content);
    const value = data.replies[role];
    const text = typeof value === "string" ? value : JSON.stringify(value);
    const model = data.models?.[role] ?? body.model;
    return Response.json(
      body.input
        ? {
            model,
            status: "completed",
            usage: data.usage,
            output: [{ type: "message", content: [{ type: "output_text", text }] }],
          }
        : { model, usage: data.usage, stop_reason: "end_turn", content: [{ type: "text", text }] },
    );
  }
  return Response.json(data.response, { status: data.httpStatus ?? 200 });
};
