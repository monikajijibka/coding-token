// v7.23 review-capability evaluation harness (item 8).
// Fixed fixtures + an explicit answer key, independent of the SKILL.md prose. It evaluates
// the MECHANICAL enforcement a review must pass: full-scope enumeration, honest read coverage,
// quote truth (no fabricated findings), severity stability, corrected re-verification, and
// per-round isolation (no reuse of a stale ledger). The answer key lives here in test/, NOT in
// the reviewed source tree or .review-scratch, so a model under review cannot read the answers.
// Model-reasoning recall (does the agent actually find the planted bug?) needs a live session;
// this harness gates the mechanical half and is deliberately honest about that boundary.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { analyze, enumerateScope } from '../skills/code-review/triage.mjs'
import { checkLedger } from '../skills/code-review/check-ledger.mjs'
import { checkFindings } from '../skills/code-review/verify-quotes.mjs'

const HEADER = ['#ifndef DRV_H', '#define DRV_H', 'void uart_write(const char *s);', 'void ghost_api(void);', '#endif'].join('\n')
const SOURCE = [
  '#include "drv.h"',
  'static unsigned g_stall;',
  'void uart_write(const char *s) { (void)s; }',
  'static void guarded_tx(const char *s) { if (g_stall) return; uart_write(s); }',
  'void command_send(void) { guarded_tx("ok"); }',
  'void command_send_b(void) { guarded_tx("ok2"); }',
  'void telemetry_task(void) { uart_write("raw"); }',
  '',
].join('\n')
const STARTUP = 'Reset_Handler:\n  b .\n'
function makeFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'review-eval-'))
  writeFileSync(join(dir, 'drv.h'), HEADER + '\n')
  writeFileSync(join(dir, 'drv.c'), SOURCE)
  writeFileSync(join(dir, 'startup.s'), STARTUP)
  return dir
}
function withFixture(fn) { const d = makeFixture(); try { return fn(d) } finally { rmSync(d, { recursive: true, force: true }) } }

const baseLedger = () => ({
  review_id: 'review-eval-base',
  generated_at: '2026-12-18T21:00:00Z',
  route: 'divide',
  files_scanned: 2, files_requested: 3, files_read: 3, files_unread: [], modules: 6,
  files: [
    { file: 'drv.h', total_lines: 5, read_ranges: [[1, 5]], coverage: 'complete' },
    { file: 'drv.c', total_lines: 8, read_ranges: [[1, 8]], coverage: 'complete' },
    { file: 'startup.s', total_lines: 3, read_ranges: [[1, 3]], coverage: 'complete' },
  ],
  state_transitions: [{ initial: 'idle', operation: 'start', immediate: 'OK', next: 'running', final: 'running' }],
  hunters: [
    { name: 'hunter-a', scope: 'drv.c', status: 'completed' },
    { name: 'hunter-b', scope: 'drv.h/startup.s', status: 'completed' },
  ],
  hunters_spawned: 2, hunters_completed: 2, hunters_interrupted: 0,
  verifiers: [
    { candidate: 'P2-1', verdict: 'CONFIRMED', verifier: 'verifier-1', reason: 'raw writer bypasses the stall guard', mechanism: 'CONFIRMED', reachability: 'NORMAL_INPUT', severity: 'P2' },
  ],
  verifiers_spawned: 1,
  findings: [{ id: 'P2-1', severity: 'P2', file: 'drv.c', line: 7, quote: "void telemetry_task(void) { uart_write(\"raw\"); }", claim: 'telemetry bypasses the TX-stall guard' }],
  triage: ['A=1 B=0 C=1', 'A|ghost_api|checked-no-issue|declared only in drv.h; no definition or call site', 'C|uart_write|finding:P2-1|telemetry_task calls the raw writer outside guarded_tx'],
  guards: ['guard: TX-stall backoff (guarded_tx) -> checked uart_write callers -> finding P2-1'],
})

test('eval/scope: enumerateScope returns the FULL requested tree, exposing .c-only narrowing', () => {
  withFixture((dir) => {
    const scope = enumerateScope([dir])
    const names = scope.map(e => e.file.replace(/\\/g, '/').split('/').pop()).sort()
    assert.deepEqual(names, ['drv.c', 'drv.h', 'startup.s'], 'answer key: 3 files incl. header + startup')
    const narrowed = baseLedger(); narrowed.files_requested = 1; narrowed.files_read = 1
    narrowed.files = [{ file: 'drv.c', total_lines: 8, read_ranges: [[1, 8]], coverage: 'complete' }]
    assert.ok(scope.length !== narrowed.files_requested, 'narrowed files_requested disagrees with the enumerated scope')
  })
})

test('eval/recall: triage surfaces the planted contract gap and multi-caller writer', () => {
  withFixture((dir) => {
    const res = analyze([dir])
    assert.ok(res.declaredNotDefined.some(d => d.name === 'ghost_api'), 'answer key: A includes ghost_api')
    assert.ok(res.multiCallerFunctions.some(fn => fn.name === 'uart_write'), 'answer key: C includes uart_write')
    assert.ok(res.guardBypassClues.some(c => c.callee === 'uart_write'), 'guard-bypass clue for the raw writer (guarded_tx is a wrapper-cand, telemetry_task is direct)')
  })
})

test('eval/gates: labeled ledger scenarios are accepted/rejected per the answer key', () => {
  const scenarios = [
    ['good review', baseLedger(), true],
    ['coverage inflated (complete but ranges do not cover)', (() => { const d = baseLedger(); d.files[1].read_ranges = [[1, 3]]; return d })(), false],
    ['coverage sum mismatch', (() => { const d = baseLedger(); d.files_read = 2; return d })(), false],
    ['severity downgrade drops a confirmed mechanism', (() => { const d = baseLedger(); d.verifiers.push({ candidate: 'F1', verdict: 'REFUTED', verifier: 'v2', reason: 'severity disputed', mechanism: 'CONFIRMED', severity: 'P2' }); d.verifiers_spawned = 2; return d })(), false],
    ['corrected P2 without re-verification', (() => { const d = baseLedger(); d.verifiers.push({ candidate: 'F2', verdict: 'REFUTED', verifier: 'v2', reason: 'premise wrong', corrected_claim: 'real defect remains', corrected_severity: 'P2' }); d.verifiers_spawned = 2; return d })(), false],
    ['history pollution: blank review_id', (() => { const d = baseLedger(); d.review_id = '  '; return d })(), false],
    ['severity anchor: FAULT_ONLY P1 without escalation_evidence', (() => { const d = baseLedger(); d.verifiers[0].reachability = 'FAULT_ONLY'; d.verifiers[0].severity = 'P1'; return d })(), false],
    ['state table missing on divide', (() => { const d = baseLedger(); delete d.state_transitions; return d })(), false],
    ['verifier budget exceeded', (() => { const d = baseLedger(); d.verifiers_spawned = 13; return d })(), false],
    ['numbered finding without CONFIRMED verifier', (() => { const d = baseLedger(); d.verifiers = [{ candidate: 'P2-1', verdict: 'REFUTED', verifier: 'v1', reason: 'no' }]; return d })(), false],
  ]
  for (const [label, ledger, expectOk] of scenarios) {
    const r = checkLedger(ledger)
    assert.equal(r.ok, expectOk, label + ': expected ok=' + expectOk + ', got errors: ' + r.errors.join('; '))
  }
})

test('eval/false-positive: the quote gate passes the real quote and rejects fabricated/non-bug quotes', () => {
  withFixture((dir) => {
    const real = checkFindings([{ file: join(dir, 'drv.c'), line: 7, quote: "void telemetry_task(void) { uart_write(\"raw\"); }", claim: 'bypass' }])
    assert.equal(real.fail, 0, 'the planted real defect quote must verify')
    const fake = checkFindings([{ file: join(dir, 'drv.c'), line: 7, quote: "void telemetry_task(void) { guarded_tx(\"raw\"); }", claim: 'fabricated' }])
    assert.equal(fake.fail, 1, 'a fabricated quote (guarded instead of raw) must be rejected')
    const nonBug = checkFindings([{ file: join(dir, 'drv.c'), line: 6, quote: "void command_send(void) { uart_write(\"ok\"); }", claim: 'false positive' }])
    assert.equal(nonBug.fail, 1, 'command_send calls guarded_tx, not the raw writer - not a bypass quote')
  })
})
