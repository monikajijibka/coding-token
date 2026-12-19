---
name: team-coding
description: Use for implementation work that can be split across two or more independent write scopes (separate files or components) so parallel implementer subagents shorten the critical path. The Lead writes a self-contained brief, gives each implementer an exclusive write scope, then reads every diff and runs the build or tests. Not for small single-file edits, unclear interfaces, or read-only reviews (use code-review). Loading it grants no permission to bypass the user's constraints.
---

# Team coding (write work with subagents)

Goal: parallelize real code changes without two writers colliding. Read-only audits belong to `code-review`; this skill is for editing code and leaving it verified.

## When to use it
- Use when the request has **>=2 independent, well-defined write scopes** (separate files/components with a settled interface) and parallel help actually shortens the critical path.
- Do **not** use it for a one-file small edit, an undecided interface, a single shared bottleneck file, or a task where the Lead cannot verify the result quickly. Do it yourself first; settle the interface before any split.
- Every extra implementer must remove real waiting or rework. Never spawn subagents just to use a team.

## Lead: write the brief before spawning
A short brief goes into your own working notes (not a long standalone document):
- **Goal / non-goals:** what the change must do and what must stay untouched (no unrelated refactors, no API drift unless required).
- **Acceptance:** exact commands/checks that must pass (build, tests, lint, smoke command) and the expected evidence.
- **Write scopes:** files/line ranges each implementer owns. Scopes MUST be disjoint; one writer per file. Shared files (config, schema, lockfile, generated files) are Lead-only or serialized.
- **Constraints:** no commit/push/GitHub; never touch DSH profile/config; no edits outside scope; follow repo conventions; no destructive actions without asking.
- **Budget/timebox:** e.g. roughly 8-10 minutes per implementer; ask for a partial report before the deadline. Two failed attempts on the same blocker = stop and report; do not loop.
- **Deliver format:** the implementer must return the four fields below.

Spawn at most 2-3 implementers in one parallel batch with the `subagent` tool. Each prompt must be self-contained: workspace path, write scope, non-goals, acceptance, constraints, budget, deliver format. While they work, do only non-conflicting prep (read interfaces, prepare tests); do NOT edit their scopes or deep-read their files to redo their work. Wait with `wait_agent`; do not poll `list_agents` after every wake.

## Implementer brief template (copy into each prompt)
```
Goal: ...
Write scope: only these files/line ranges: ...
Must not touch: ... (shared files, other scopes, unrelated code)
Acceptance: run <commands>; expected result <...>
Constraints: read before edit; minimal change; no commit/push; no scope expansion.
Budget: ~N minutes; report partial progress before the deadline.
Deliver:
完成: ...
改动: file + behavior change
证据: commands run and their actual output (or 'not run')
风险/未覆盖: ...
建议下一步: ... (optional)
```
Implementer rules: only edit your scope; keep the diff minimal; read the file before editing; if the same approach fails twice, stop and report the blocker; never claim a build/test passed without running it.

## Lead integration (mandatory)
1. When an implementer returns, **read the actual diff/files yourself** - not just its summary. Check write-scope compliance, minimality and API compatibility.
2. Run the acceptance build/tests yourself; a subagent's 'tests pass' alone is not evidence. Spot-check the diff and any claimed command output.
3. Fix integration issues yourself or send one narrow follow-up brief. For a replacement, pass a handoff: what was tried, files already changed, remaining scope, and known blockers. Do not spawn a replacement just to keep the headcount.
4. If an implementer times out or is blocked, interrupt it and take over (record who took over) rather than waiting indefinitely.
5. Final report: which agent did which part, files changed, verification commands and actual results, unresolved risks/not covered. Never present an unverified claim as passed. Then perform the v7.30 diff-review and final-accounting steps below.

## v7.30: close the edit round
- **Final team accounting (mandatory):** after the last edit and verification, run `node coding-token/team-usage.js --workspace . --recent 360` (or `--session <id>`) and report the total from that final snapshot. A snapshot from before the edit round is stale; never reuse it. `/tokens team` reads the same live data.
- **Review the changed hunks after edits:** run the fix-verify / diff review path of `code-review` on the changed files and hunks (changed files only; no full-tree re-read by default). A successful build or test is not a review. Use a full-tree review only when the user explicitly asks for it.

## Do not
- Do not let two implementers edit the same file or shared config in parallel.
- Do not use subagents for read-only review here; use code-review with its hunters/verifiers.
- Do not commit, push, change DSH profile/config, or run destructive commands unless the user explicitly asks.
