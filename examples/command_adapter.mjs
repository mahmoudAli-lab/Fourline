// A trusted command provider for a locally running Ollama server.
import { text } from "node:stream/consumers";

const model = process.env.OLLAMA_MODEL;
if (!model) throw new Error("Set OLLAMA_MODEL to the installed model name.");
const response = await fetch("http://127.0.0.1:11434/api/generate", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ model, prompt: await text(process.stdin), stream: false }),
  redirect: "error",
  signal: AbortSignal.timeout(540000),
});
if (!response.ok) throw new Error("Ollama returned HTTP " + response.status);
const result = await response.json();
if (!result.done || result.done_reason === "length" || typeof result.response !== "string")
  throw new Error("Local model stopped before completing the response.");
console.log(result.response);
