// Preload only in the adapter tests. Exercise normal CLI parsing, Git, worktrees
// and persistence, replacing just the external services at their process boundary.
import childProcess from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";

const trace = (record) => appendFileSync(process.env.FIXTURE_TRACE, JSON.stringify(record) + "\n");
const data = JSON.parse(readFileSync(process.env.FIXTURE_DATA, "utf8"));
const spawnSync = childProcess.spawnSync;
const result = (stdout) => ({ stdout, stderr: "", status: 0, signal: null });

childProcess.spawnSync = (file, args, options) => {
  const cmd = basename(file)
    .toLowerCase()
    .replace(/\.exe$/, "");
  if (cmd === "git") {
    if (!args.includes("push")) return spawnSync(file, args, options);
    trace({ cmd: "push", args });
    return result("");
  }
  if (cmd === "node") return spawnSync(file, args, options);
  const { cwd, env, input } = options;
  trace({ cmd, args, cwd, input, host: env?.GH_HOST, disabled: env?.GH_PROMPT_DISABLED });
  if (cmd === "gh") {
    const key = args.slice(0, 2).join(" ");
    if (key === "issue list") return result(JSON.stringify([data.issue]));
    if (key === "issue view") return result(JSON.stringify(data.issue));
    if (key === "pr list") return result(JSON.stringify(data.existing ?? []));
    if (key === "pr create") return result(data.url);
  }
  if (cmd === "claude") return result(JSON.stringify(data.claude));
  if (cmd === "codex") return result(JSON.stringify(data.codex));
  throw Error("Unexpected external command in offline test: " + cmd);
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
  return Response.json(data.response, { status: data.httpStatus ?? 200 });
};
