"""Example command bridge for a local Ollama model using its native generate API."""
import json
import os
import sys
import urllib.request

payload = {"model": os.environ["OLLAMA_MODEL"], "prompt": sys.stdin.read(), "stream": False}
request = urllib.request.Request("http://127.0.0.1:11434/api/generate",
                                 data=json.dumps(payload).encode(),
                                 headers={"Content-Type": "application/json"})
with urllib.request.urlopen(request, timeout=540) as response:
    result = json.load(response)
if not result.get("done") or result.get("done_reason") == "length":
    raise SystemExit("Local model stopped before completing the response.")
print(result["response"])
