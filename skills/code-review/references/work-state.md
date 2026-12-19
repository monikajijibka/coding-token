# Working state (v7.32) — compaction-durable continuity for long coding tasks

The `codingWorkState` projection keeps a compact working state that survives compaction and reload.
It is rendered into your prompt automatically while a coding skill is active. Feed it by emitting a
fenced block in your assistant text (the projection parses the first one per message):

```work-state
{"phase":"implement","goal":"...","constraints":["..."],"facts":[{"text":"...","file":"main.c"}],"hypotheses":[{"text":"...","status":"open"}],"counterexamples":["..."],"todos":[{"text":"...","done":false}]}
```

Rules:
- Update the block at phase changes, when a fact is confirmed, after editing a file, and before a handoff.
- v7.37: the projection prefers a marker in visible assistant text, and falls back to a `reasoning` block when visible text has none (a model may put the work-state block only in its reasoning — that still counts).
- Keep it short: goal + hard constraints + confirmed facts (with source file) + open todos. Do not paste chain-of-thought.
- Facts cite a file; when you edit that file the projection marks the fact STALE — re-verify before relying on it.
- Reuse confirmed facts; do not re-derive them. Re-read a file only when a new question needs new lines or it changed.
- If the prompt shows a stagnation nudge (no new evidence for several steps), switch verification method or conclude.
- If a skill/reference result was pruned, do NOT reload it; use this work-state and your ledger.
- Mechanical signals (files read, repeated reads, stagnation) are tracked automatically from tool events; you only supply the semantic fields.
