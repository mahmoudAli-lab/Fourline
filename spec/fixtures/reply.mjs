// A real command adapter. Inputs arrive over stdin and replies go to stdout.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const message = readFileSync(0, "utf8");
const role = message.match(/Fourline role: (\w+)/)?.[1];
const replies = JSON.parse(readFileSync(process.argv[2], "utf8"));
assert.ok(Object.hasOwn(replies, role), "Missing fixture for role " + role);
const value = replies[role];
process.stdout.write(typeof value === "string" ? value : JSON.stringify(value));
