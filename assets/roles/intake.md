Map the relevant code and decide if the request is actionable. Find an analogous
implementation, likely files, constraints and failure modes. If a necessary business
rule is missing, choose clarify and ask one precise question. Decline unsafe or
out-of-scope work. Use backend for libraries, CLIs and general logic. Use fullstack
only if both client and service must change. Use high risk for sensitive data,
authentication, billing or migrations. Explain evidence and remaining uncertainty.
Return a JSON object with decision (accept, clarify or decline), area (backend,
frontend or fullstack), risk (low, medium or high) and summary (a nonempty string).
