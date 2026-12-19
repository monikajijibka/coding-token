# Review -> implementation handoff (v7.32)

When a review is followed by a fix, do NOT carry the whole review context into the edit. Emit a compact
handoff (in the work-state `handoff` field and/or the report) and start the implementation from it:

```work-state
{"phase":"handoff","handoff":{"summary":"...","findings":["P2-1"],"files":["main.c"],"locations":["main.c:803-826"],"invariants":["keep fail-safe stop","do not change normal turn behavior"],"checks":["build.cmd","boundary test"],"risks":["needs on-board confirmation"]}}
```

Implementation then:
1. Reads the handoff to locate the change targets (not the full review transcript).
2. Re-reads the actual source about to be edited plus necessary direct callers (fresh, not the stale review copy).
3. Does NOT re-read all unchanged files.
4. Keeps the user's explicit constraints and the confirmed invariants from the handoff.
5. After the edit, reviews only the changed hunks and affected paths (fix-verify / diff review), then re-collects team-usage.

The handoff keeps goal/constraints/decisions/evidence; it drops redundant source dumps and rejected candidates.
