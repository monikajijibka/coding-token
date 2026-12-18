import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync as readBytes } from 'node:fs'
import { analyze, formatReport, buildLedgerSkeleton, writeLedgerSkeleton } from '../skills/code-review/triage.mjs'

const header = [
  '#ifndef APP_H',
  '#define APP_H',
  '#include <stdint.h>',
  'uint8_t foo(void);',
  'uint8_t bar(uint8_t x);',
  'static inline uint8_t inl(void) { return 1; }',
  '#endif',
].join('\n')
const source = [
  '#include "app.h"',
  'static uint8_t g_gate;',
  'static uint8_t g_one;',
  'static uint8_t g_single;',
  'static void low_write(uint8_t v)',
  '{',
  '  if (v) { g_gate = 1; }',
  '  g_one = 1;',
  '}',
  'static void wrapper(void)',
  '{',
  '  if (g_gate == 0) { return; }',
  '  g_gate = 0;',
  '  low_write(1);',
  '  g_single = 2;',
  '}',
  'uint8_t foo(void)',
  '{',
  '  const char *s = "low_write(0) { g_gate = 1; }";',
  '  /* low_write(2); g_gate = 1; */',
  '  wrapper();',
  '  low_write(2);',
  '  return g_gate + g_one + g_single;',
  '}',
].join('\n')

function makeFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'triage-'))
  writeFileSync(join(dir, 'app.h'), header + '\n')
  writeFileSync(join(dir, 'app.c'), source + '\n')
  return dir
}
function withFixture(fn) {
  const dir = makeFixture()
  try { return fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('triage: detects header declarations with no definition, ignores defined/inline ones', () => {
  withFixture((dir) => {
    const res = analyze([dir])
    assert.deepEqual(res.declaredNotDefined.map(d => d.name), ['bar'])
    assert.equal(res.declaredNotDefined[0].file, 'app.h')
    assert.equal(res.declaredNotDefined[0].line, 5)
  })
})

test('triage: lists only globals written from >=2 distinct functions', () => {
  withFixture((dir) => {
    const res = analyze([dir])
    assert.deepEqual(res.multiWriterGlobals.map(g => g.name), ['g_gate'])
    assert.deepEqual(res.multiWriterGlobals[0].writers.map(w => w.fn), ['low_write', 'wrapper'])
  })
})

test('triage: lists only project functions with >=2 distinct callers, with call-site lines', () => {
  withFixture((dir) => {
    const res = analyze([dir])
    assert.deepEqual(res.multiCallerFunctions.map(f => f.name), ['low_write'])
    assert.deepEqual(res.multiCallerFunctions[0].callers.map(c => c.fn), ['wrapper', 'foo'])
    for (const c of res.multiCallerFunctions[0].callers) assert.ok(c.line > 0)
  })
})

test('triage: formatted report has the three sections and real candidates; comments/strings ignored', () => {
  withFixture((dir) => {
    const out = formatReport(analyze([dir]))
    assert.match(out, /## A\. Declared in a header, defined nowhere \(1\)/)
    assert.match(out, /- bar - declared app\.h:5/)
    assert.match(out, /## B\. g_\* globals written in >=2 functions \(1\)/)
    assert.match(out, /- g_gate - 2 writers: low_write\(app\.c:\d+\), wrapper\(app\.c:\d+\)/)
    assert.match(out, /## C\. Project functions called from >=2 functions \(1\)/)
    assert.match(out, /- low_write \[app\.c:\d+\] - 2 callers: wrapper\(app\.c:\d+\), foo\(app\.c:\d+\)/)
    assert.ok(!out.includes('- foo - declared'))
    assert.ok(!out.includes('- inl - declared'))
    assert.ok(!out.includes('- g_one -'))
    assert.ok(!out.includes('- g_single -'))
    assert.ok(!out.includes('- wrapper ['))
    assert.ok(!out.includes('strlen'))
  })
})

test('triage: annotates caller roles and flags guard-bypass clues for writer-like callees', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-clue-'))
  try {
    writeFileSync(join(dir, 'drv.h'), ['void hw_tx(const char *s);', 'void wx_call(void);', 'void wy_call(void);', 'void task_poll(void);', ''].join('\n'))
    writeFileSync(join(dir, 'drv.c'), [
      '#include "drv.h"',
      'static unsigned g_stall;',
      'void hw_tx(const char *s)',
      '{',
      '  if (s) { g_stall = 0; }',
      '}',
      'static void guarded_tx_impl(const char *s)',
      '{',
      '  if (g_stall) { return; }',
      '  hw_tx(s);',
      '}',
      'void wx_call(void) { guarded_tx_impl("x"); }',
      'void wy_call(void) { guarded_tx_impl("y"); }',
      'void task_poll(void) { hw_tx("z"); }',
      '',
    ].join('\n'))
    const res = analyze([dir])
    const hw = res.multiCallerFunctions.find(f => f.name === 'hw_tx')
    assert.ok(hw, 'hw_tx must be listed as a multi-caller function')
    assert.equal(hw.writerLike, true)
    const roles = Object.fromEntries(hw.callers.map(c => [c.fn, c.role]))
    assert.equal(roles.guarded_tx_impl, 'wrapper-cand')
    assert.equal(roles.task_poll, 'direct')
    assert.equal(hw.callers.find(c => c.fn === 'guarded_tx_impl').callerCallers, 2)
    assert.equal(res.guardBypassClues.length, 1)
    assert.equal(res.guardBypassClues[0].callee, 'hw_tx')
    assert.deepEqual(res.guardBypassClues[0].wrapperCallers.map(c => c.fn), ['guarded_tx_impl'])
    assert.deepEqual(res.guardBypassClues[0].otherCallers.map(c => c.fn), ['task_poll'])
    const out = formatReport(res)
    assert.match(out, /## D\. Guard-bypass clues \(1\)/)
    assert.match(out, /- hw_tx \[drv\.c:\d+\] - wrapper-cand: guarded_tx_impl\(drv\.c:\d+\) \| other callers: task_poll\(drv\.c:\d+\)/)
    const cLine = out.split('\n').find(l => l.startsWith('- hw_tx ['))
    assert.ok(cLine, 'hw_tx C line must exist')
    assert.match(cLine, /roles: guarded_tx_impl=wrapper-cand\(2 callers\), task_poll=direct\(0 callers\)/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('triage: flags state-reset callees called by mode-switch-looking helpers (section E)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-mode-'))
  try {
    writeFileSync(join(dir, 'mx.h'), ['void drive_coast(void);', 'void mode_solo_drive(void);', 'void other_path(void);', ''].join('\n'))
    writeFileSync(join(dir, 'mx.c'), [
      '#include "mx.h"',
      'static unsigned g_state;',
      'void drive_coast(void)',
      '{',
      '  g_state = 0;',
      '}',
      'void mode_solo_drive(void) { drive_coast(); }',
      'void other_path(void) { drive_coast(); }',
      '',
    ].join('\n'))
    const res = analyze([dir])
    assert.equal(res.modeSwitchClues.length, 1)
    assert.equal(res.modeSwitchClues[0].callee, 'drive_coast')
    assert.deepEqual(res.modeSwitchClues[0].callers.map(c => c.fn), ['mode_solo_drive'])
    const out = formatReport(res)
    assert.match(out, /## E\. Mode-switch cleanup clues \(1\)/)
    assert.match(out, /- drive_coast \[mx\.c:\d+\] <- mode_solo_drive\(mx\.c:\d+\) -> verify the helper clears ALL state the other modes consume/)
    assert.ok(out.includes('sibling command handlers may clear state differently'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('triage: --ledger skeleton has header + one empty line per A/B/C entry and writes UTF-8 without BOM', () => {
  withFixture((dir) => {
    const res = analyze([dir])
    const skel = buildLedgerSkeleton(res)
    assert.deepEqual(Object.keys(skel), ['findings', 'triage', 'guards'])
    assert.deepEqual(skel.findings, [])
    assert.deepEqual(skel.guards, [])
    assert.equal(skel.triage.length, 1 + res.declaredNotDefined.length + res.multiWriterGlobals.length + res.multiCallerFunctions.length)
    assert.equal(skel.triage[0], 'A=1 B=1 C=1')
    assert.ok(skel.triage.includes('A|bar||'))
    assert.ok(skel.triage.includes('B|g_gate||'))
    assert.ok(skel.triage.includes('C|low_write||'))
    for (const line of skel.triage.slice(1)) {
      const p = line.split('|')
      assert.equal(p.length, 4)
      assert.equal(p[2], '')
      assert.equal(p[3], '')
    }
    const out = join(dir, 'nested', 'ledger.json')
    const wrote = writeLedgerSkeleton(res, out)
    assert.deepEqual(wrote, skel)
    const bytes = readBytes(out)
    assert.notDeepEqual([bytes[0], bytes[1], bytes[2]], [0xEF, 0xBB, 0xBF], 'skeleton must not start with a UTF-8 BOM')
    const parsed = JSON.parse(bytes.toString('utf8'))
    assert.equal(parsed.triage.length, skel.triage.length)
    assert.equal(parsed.triage[0], 'A=1 B=1 C=1')
  })
})

test('triage: deterministic across runs and file-argument friendly', () => {
  withFixture((dir) => {
    const a = formatReport(analyze([dir]))
    const b = formatReport(analyze([dir]))
    assert.equal(a, b)
    const direct = analyze([join(dir, 'app.h'), join(dir, 'app.c')])
    assert.deepEqual(direct.declaredNotDefined.map(d => d.name), ['bar'])
  })
})
