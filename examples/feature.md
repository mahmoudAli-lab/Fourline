# Check an AI agent’s token budget before a request

The sample agent currently allows every request. Update `canRun(requested, remaining)`
to return true only when the request fits the remaining budget. Both arguments
are validated nonnegative integer token counts.

With 1,000 tokens remaining, the agent should do the following.

- Allow a request for 999 tokens.
- Allow a request for exactly 1,000 tokens.
- Block a request for 1,001 tokens.

Change only `agent.mjs` and `agent.test.mjs`. Run `node --test agent.test.mjs`.
Keep the function pure. No external API or token accounting service is needed.
