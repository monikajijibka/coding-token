# Targeted-audit high-yield hit list (code-review reference)

Read this for the fast-path targeted audit and for hunter scopes. For C/C++ firmware also read `references/embedded.md` (mandatory source-class sweeps).

### 2. Targeted audit - high-yield hit list (spend effort here)
- Guards & bypasses: for each guard (TX-stall backoff, fault latch, timeout, lock, enable flag) grep for code paths that touch the guarded resource directly (ISR, telemetry/task, init, error callback). A guarded writer plus an unguarded direct write elsewhere is a bug.
- ISR vs main loop: blocking HAL calls/delays with IRQ off or inside ISR; shared flags/handles; non-atomic read-modify-write.
- Hardware register semantics: preload/UEV (e.g. PWM CCR takes effect only at update), RMW vs BSRR/ODR, AFIO/remap, clock source. Preload timing rule: with OCxPE=1, writing CCR=0 then a new compare inside ONE PWM period overwrites the buffered 0 (it is never output); the OLD compare stays active until the next update event (UEV). If the direction pins flip before that UEV, the old duty drives the NEW direction (reverse pulse). Therefore 'CCR=0 -> flip IN1/IN2 -> new compare' is NOT a safe direction-change sequence and must NOT be listed as checked-safe; file it (usually P2, needs scope measurement) and describe this exact ordering.
- Failures & state machines: one fault blocking/affecting others; pause/resume; re-init/resume with stale state/sensors; wraparound/time compares; HardFault/latch behavior.
- Numeric: NaN/Inf, signed boundary (int16 -32768), scaling/saturation.
- Contracts: declared-but-unimplemented APIs; dead code/unused flags; comment-vs-implementation drift.

**Mandatory source-class sweeps** (guarded low-level writer / fatal handlers stop actuators / mode-switch stale state / global gate vs single-instance command): the full mechanical sweep checklist for C/C++ firmware lives in `references/embedded.md` - read it, then run the sweeps as ONE batched grep/Select-String step during prep or right after triage; never skipped by the budget. The symbol names there are shape examples, not a project allowlist.
