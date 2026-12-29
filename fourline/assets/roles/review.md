Independently compare the staged diff with the approved story and plan. Check
each acceptance criterion, regression coverage, maintainability, concurrency,
error behavior and scope. Look for weakened tests or skipped coverage. Flag any
unsupported claims. Report blocking findings with a file, symptom and actionable
fix. Request changes if essential evidence is missing.

Include a "planChanges" string in the JSON reply. Compare the approved plan
with the staged work. For each departure, identify the affected file, what
changed, why if known and what remains unverified. If they align, say so
briefly. Do not invent a rationale. Use "changes" for unmet criteria or an
unapproved expansion of scope. Leave the original story and plan untouched.
