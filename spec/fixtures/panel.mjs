// Each real process waits for all the others to start. A sequential runner
// times out deterministically, without comparing process start times.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
const prompt = readFileSync(0, "utf8");
const role = prompt.match(/Fourline role: (\w+)/)[1];
const path = process.argv[2];
const { barrier, ...responses } = JSON.parse(readFileSync(path, "utf8"));
if (barrier.includes(role)) {
  writeFileSync(path + "-" + role, prompt);
  const end = Date.now() + 8000;
  while (!barrier.every((r) => existsSync(path + "-" + r))) {
    if (Date.now() >= end) throw new Error("Missing concurrent reviewer");
    await sleep(20);
  }
}
const reply = responses[role];
process.stdout.write(typeof reply === "string" ? reply : JSON.stringify(reply));
