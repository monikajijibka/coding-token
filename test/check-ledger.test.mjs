import test from 'node:test'
import assert from 'node:assert/strict'
import { checkLedger, parseLedger } from '../skills/code-review/check-ledger.mjs'

const good = () => ({
  findings: [{ id: 'P2-1', severity: 'P2', file: 'a.c', line: 10, quote: 'x = 1;', claim: 'writer bypass' }],
  triage: [
    'A=1 B=1 C=1',
    'A|foo|checked-no-issue|no definition and no call site in scanned Src/Inc',
    'B|g_x|finding:P2-1|written directly while the guard is inactive',
    'C|bar|checked-no-issue|all callers traced through the guard',
  ],
  guards: ['guard: g_x -> checked set_x -> finding:P2-1'],
})

test('check-ledger: complete ledger passes with counts', () => {
  const r = checkLedger(good())
  assert.equal(r.ok, true)
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.counts, { findings: 1, triage: 3, guards: 1 })
})

test('check-ledger: catches empty triage dispositions and reasons (the v7.15 silent-fill bug)', () => {
  const d = good()
  d.triage = ['A=1 B=0 C=0', 'A|foo||']
  const r = checkLedger(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('EMPTY disposition')), 'empty disposition must be reported')
  assert.ok(r.errors.some(e => e.includes('EMPTY reason')), 'empty reason must be reported')
})

test('check-ledger: catches count mismatch, dangling triage and guard references', () => {
  const d = good()
  d.triage[1] = 'A|foo|checked-no-issue|ok'
  d.triage.push('C|bar|finding:P9-9|phantom')
  d.guards = ['guard: g_x -> checked set_x -> finding:P8-8']
  const r = checkLedger(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('counts mismatch for C')), 'count mismatch reported')
  assert.ok(r.errors.some(e => e.includes('references missing finding:P9-9')), 'dangling triage ref reported')
  assert.ok(r.errors.some(e => e.includes('references missing finding:P8-8')), 'dangling guard ref reported')
})

test('check-ledger: catches duplicate/malformed finding ids and missing fields', () => {
  const d = good()
  d.findings.push({ id: 'P2-1', severity: 'high', file: '', line: 0, quote: '', claim: '' })
  d.triage[2] = 'B|g_x|finding:P2-1|writer bypass'
  const r = checkLedger(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('duplicate: P2-1')), 'duplicate id reported')
  assert.ok(r.errors.some(e => e.includes('severity must be P0/P1/P2...')), 'bad severity reported')
  assert.ok(r.errors.some(e => e.includes('file is required')), 'missing file reported')
  assert.ok(r.errors.some(e => e.includes('line must be a positive integer')), 'bad line reported')
  assert.ok(r.errors.some(e => e.includes('quote is required')), 'missing quote reported')
  assert.ok(r.errors.some(e => e.includes('claim is required')), 'missing claim reported')
})

test('check-ledger: malformed lines, bad dispositions and an empty object are rejected', () => {
  let r = checkLedger({})
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('findings must be an array')))
  const d = good()
  d.triage = ['A=1 B=0 C=0', 'A|foo|maybe|reason', 'garbage']
  d.findings = []
  r = checkLedger(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('malformed; expected group|name|disposition|reason')), 'malformed line reported')
  assert.ok(r.errors.some(e => e.includes("invalid disposition 'maybe'")), 'invalid disposition reported')
  assert.ok(r.errors.some(e => e.includes('triage line count is 3, expected 1 + A + B + C = 2')), 'line-count mismatch reported')
  assert.ok(parseLedger('\uFEFF' + JSON.stringify(good())).findings.length === 1, 'BOM tolerated')
})