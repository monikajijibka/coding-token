import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { emptyState, applyEvent, cacheHitRate, promptTokens, totalTokens } from '../stats.js'

// Fixture captured from a real session log (field locations preserved, bulk payloads
// trimmed). Unlike the hand-written fake events elsewhere, these are the host's actual
// event shapes, so a fold that misreads a real field location fails here.
const here = dirname(fileURLToPath(import.meta.url))
const fixture = JSON.parse(readFileSync(join(here, 'fixtures', 'real-events.json'), 'utf8'))
const events = fixture.events

test('real-session replay: model-visible toolCalls and inner ptcCalls are not double-counted', () => {
  const s = events.reduce(applyEvent, emptyState())
  const nCall = events.filter(e => e.type === 'tool/call').length
  const nPtc = events.filter(e => e.type === 'tool/ptc-dispatch').length
  assert.equal(s.toolCalls, nCall, 'toolCalls must equal the model-visible tool/call count')
  assert.equal(s.ptcCalls, nPtc, 'ptcCalls must equal the inner dispatch count')
  assert.equal(s.usageCalls, events.filter(e => e.type === 'assistant/message').length)
  const nOuterErr = events.filter(e => e.type === 'tool/result' && e.data?.message?.isError === true).length
  const nInnerErr = events.filter(e => e.type === 'tool/ptc-dispatch' && e.data?.isError === true).length
  assert.equal(s.toolErrors, nOuterErr, 'toolErrors must equal outer failures only')
  assert.equal(s.ptcErrors, nInnerErr, 'ptcErrors must equal inner failures only')
})

test('real-session replay: deterministic, JSON-safe, checkpoint+suffix equals full', () => {
  const full = events.reduce(applyEvent, emptyState())
  const mid = Math.floor(events.length / 2)
  const prefix = events.slice(0, mid).reduce(applyEvent, emptyState())
  const replayed = events.slice(mid).reduce(applyEvent, JSON.parse(JSON.stringify(prefix)))
  assert.deepEqual(replayed, full)
  assert.deepEqual(JSON.parse(JSON.stringify(full)), full)
})

test('real-session replay: sane derived metrics and no leaked pending calls', () => {
  const s = events.reduce(applyEvent, emptyState())
  const hit = cacheHitRate(s)
  assert.ok(hit === null || (hit >= 0 && hit <= 1), 'cache hit must be null or within [0,1]')
  assert.ok(promptTokens(s) >= 0 && totalTokens(s) >= promptTokens(s))
  assert.deepEqual(s.pendingCalls, {}, 'turn/end must clear abandoned pending calls')
  for (const k of ['calls','inputTokens','outputTokens','toolCalls','ptcCalls','toolErrors','turns']) {
    assert.ok(Number.isFinite(s[k]) && s[k] >= 0, k + ' must be non-negative finite')
  }
})
