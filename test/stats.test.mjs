import test from 'node:test'
import assert from 'node:assert/strict'
import {
  KEY, STATE_VERSION, emptyState, applyEvent, cacheHitRate, promptTokens, totalTokens, formatSummary,
  aggregateTeamUsage, costPerFinding, formatTeamSummary,
} from '../stats.js'

const usage = (inputTokens, outputTokens, cacheReadTokens = 0, extra = {}) => ({
  inputTokens, outputTokens, cacheReadTokens, ...extra,
})

test('empty state has zero counters and JSON-safe shape', () => {
  const s = emptyState()
  assert.equal(s.calls, 0)
  assert.equal(s.toolCalls, 0)
  assert.equal(s.usageCalls, 0)
  assert.deepEqual(s.tools, {})
  assert.equal(JSON.stringify(s), JSON.stringify(JSON.parse(JSON.stringify(s))))
})

test('assistant/message accumulates usage buckets and counts a model response', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'assistant/message', data: { usage: usage(100, 20, 300, { cacheWriteTokens: 50, reasoningTokens: 5 }) } })
  assert.equal(s.usageCalls, 1)
  assert.equal(s.inputTokens, 100)
  assert.equal(s.outputTokens, 20)
  assert.equal(s.cacheReadTokens, 300)
  assert.equal(s.cacheWriteTokens, 50)
  assert.equal(s.reasoningTokens, 5)
  assert.equal(promptTokens(s), 450)
  assert.equal(totalTokens(s), 470)
  assert.ok(Math.abs(cacheHitRate(s) - 300 / 450) < 1e-9)
})

test('assistant/message without usage is ignored (same reference)', () => {
  const s = emptyState()
  assert.equal(applyEvent(s, { type: 'assistant/message', data: {} }), s)
  assert.equal(applyEvent(s, { type: 'assistant/message', data: { usage: null } }), s)
})

test('unrelated events return the same state reference', () => {
  const s = emptyState()
  assert.equal(applyEvent(s, { type: 'user/message', data: {} }), s)
  assert.equal(applyEvent(s, { type: 'some/unknown', data: { x: 1 } }), s)
  assert.equal(applyEvent(s, null), s)
  assert.equal(applyEvent(s, { type: 'step/start', data: {} }), s)
})

test('tool/call counts calls by name and tool/result counts errors', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'tool/call', data: { name: 'read_file' } })
  s = applyEvent(s, { type: 'tool/call', data: { name: 'read_file' } })
  s = applyEvent(s, { type: 'tool/call', data: { name: 'pwsh' } })
  s = applyEvent(s, { type: 'tool/result', data: { message: { isError: false } } })
  assert.equal(s.toolCalls, 3)
  assert.equal(s.toolErrors, 0)
  assert.deepEqual(s.tools.read_file, { calls: 2, errors: 0 })
  assert.deepEqual(s.tools.pwsh, { calls: 1, errors: 0 })
})

test('tool/result error attributes to the tool name of its callId', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'tool/call', data: { name: 'run_code', callId: 'c1' } })
  s = applyEvent(s, { type: 'tool/result', data: { message: { isError: true, toolCallId: 'c1' } } })
  assert.equal(s.toolCalls, 1)
  assert.equal(s.toolErrors, 1)
  assert.deepEqual(s.tools.run_code, { calls: 1, errors: 1 })
  assert.deepEqual(s.pendingCalls, {})
  // a success result for an unknown callId is ignored and leaves state unchanged
  const before = s
  assert.equal(applyEvent(s, { type: 'tool/result', data: { message: { isError: false, toolCallId: 'missing' } } }), before)
})

test('PTC sub-dispatches are counted in ptcCalls/ptcErrors, separate from model-visible counters', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'tool/ptc-dispatch', data: { name: 'grep', isError: false } })
  s = applyEvent(s, { type: 'tool/ptc-dispatch', data: { name: 'grep', isError: true } })
  assert.equal(s.ptcCalls, 2)
  assert.equal(s.toolCalls, 0)
  assert.equal(s.ptcErrors, 1)
  assert.equal(s.toolErrors, 0)
  assert.deepEqual(s.tools.grep, { calls: 2, errors: 1 })
})

test('compaction/prune and turn/start counters', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'compaction/prune', data: {} })
  s = applyEvent(s, { type: 'turn/start', data: { turn: 1 } })
  assert.equal(s.prunedResults, 1)
  assert.equal(s.turns, 1)
})

test('cacheHitRate is null when no prompt tokens; bounded otherwise', () => {
  assert.equal(cacheHitRate(emptyState()), null)
  let s = emptyState()
  s = applyEvent(s, { type: 'assistant/message', data: { usage: usage(0, 5, 100) } })
  assert.equal(cacheHitRate(s), 1)
})

test('cacheHitRate is null when the adapter never reported cache buckets', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'assistant/message', data: { usage: { inputTokens: 500, outputTokens: 10 } } })
  assert.equal(s.cacheReported, false)
  assert.equal(cacheHitRate(s), null)
  // explicit cache fields (even zero) mark the adapter as cache-reporting
  let t = emptyState()
  t = applyEvent(t, { type: 'assistant/message', data: { usage: { inputTokens: 500, outputTokens: 10, cacheReadTokens: 0 } } })
  assert.equal(t.cacheReported, true)
  assert.equal(cacheHitRate(t), 0)
})

test('state is deterministic and JSON round-trips through the fold', () => {
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'assistant/message', data: { usage: usage(10, 2, 30) } },
    { type: 'tool/call', data: { name: 'a' } },
    { type: 'tool/result', data: { message: { isError: true } } },
    { type: 'tool/ptc-dispatch', data: { name: 'b', isError: false } },
    { type: 'assistant/message', data: { usage: usage(5, 1, 60) } },
  ]
  const a = events.reduce(applyEvent, emptyState())
  const b = events.reduce(applyEvent, JSON.parse(JSON.stringify(emptyState())))
  assert.deepEqual(a, b)
  // checkpoint + suffix replay equals full replay
  const prefix = events.slice(0, 3).reduce(applyEvent, emptyState())
  const replayed = events.slice(3).reduce(applyEvent, JSON.parse(JSON.stringify(prefix)))
  assert.deepEqual(replayed, a)
})

test('formatSummary mentions usage, cache hit and tools', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'assistant/message', data: { usage: usage(100, 20, 300) } })
  s = applyEvent(s, { type: 'tool/call', data: { name: 'read_file' } })
  const text = formatSummary(s)
  assert.match(text, /Token usage/)
  assert.match(text, /cache hit/)
  assert.match(text, /read_file/)
})

test('exports stable key and version', () => {
  assert.equal(KEY, 'codingTokens')
  assert.equal(STATE_VERSION, 3)
})

test('REGRESSION run_code wrapper is not double-counted with its PTC sub-calls', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'tool/call', data: { name: 'run_code', callId: 'p1' } })
  s = applyEvent(s, { type: 'tool/ptc-dispatch', data: { name: 'read', isError: false } })
  s = applyEvent(s, { type: 'tool/ptc-dispatch', data: { name: 'grep', isError: false } })
  s = applyEvent(s, { type: 'tool/result', data: { message: { isError: false, toolCallId: 'p1' } } })
  assert.equal(s.toolCalls, 1, 'one model-visible run_code program, not 1+2')
  assert.equal(s.ptcCalls, 2, 'inner PTC sub-calls tracked separately')
  assert.deepEqual(s.tools.run_code, { calls: 1, errors: 0 })
})

test('REGRESSION cacheReadTokens:null is not cache-reporting (n/a, not 0%)', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'assistant/message', data: { usage: { inputTokens: 500, outputTokens: 10, cacheReadTokens: null } } })
  assert.equal(s.cacheReported, false)
  assert.equal(cacheHitRate(s), null)
})

test('REGRESSION pendingCalls are cleared at turn end (abandoned calls do not accumulate)', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'tool/call', data: { name: 'read', callId: 'c1' } })
  s = applyEvent(s, { type: 'tool/call', data: { name: 'grep', callId: 'c2' } })
  assert.equal(Object.keys(s.pendingCalls).length, 2)
  s = applyEvent(s, { type: 'turn/end', data: { turn: 1 } })
  assert.deepEqual(s.pendingCalls, {})
})

test('REGRESSION toolErrors counts only outer failures; inner failures go to ptcErrors', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'tool/call', data: { name: 'run_code', callId: 'p1' } })
  s = applyEvent(s, { type: 'tool/ptc-dispatch', data: { name: 'read', isError: true } })
  s = applyEvent(s, { type: 'tool/result', data: { message: { isError: true, toolCallId: 'p1' } } })
  assert.equal(s.toolErrors, 1, 'only the outer model-visible failure counts in toolErrors')
  assert.equal(s.ptcErrors, 1, 'the inner sub-call failure counts in ptcErrors')
})

// v7.23 team-level aggregation: parent-only totals under-report a divide-and-verify review.
const stateWith = (input, output, cacheRead = 0) => {
  let s = emptyState()
  s = applyEvent(s, { type: 'assistant/message', data: { usage: usage(input, output, cacheRead) } })
  return s
}

test('v7.23 aggregateTeamUsage sums lead + hunters + verifiers and breaks down by role', () => {
  const team = aggregateTeamUsage([
    { role: 'lead', state: stateWith(100, 20, 300) },
    { role: 'hunter', state: stateWith(50, 10, 100) },
    { role: 'hunter', state: stateWith(40, 8, 80) },
    { role: 'verifier', state: stateWith(30, 6, 60) },
  ])
  assert.equal(team.sessions, 4)
  assert.equal(team.totals.inputTokens, 220)
  assert.equal(team.totals.outputTokens, 44)
  assert.equal(team.totals.cacheReadTokens, 540)
  assert.equal(team.totalTokens, 220 + 44 + 540)
  assert.equal(team.byRole.hunter.sessions, 2)
  assert.equal(team.byRole.hunter.inputTokens, 90)
  assert.equal(team.byRole.verifier.sessions, 1)
  assert.equal(team.interruptedTokens, 0)
})

test('v7.23 aggregateTeamUsage counts interrupted-member tokens as waste', () => {
  const interrupted = stateWith(200, 40, 400)
  const team = aggregateTeamUsage([
    { role: 'lead', state: stateWith(100, 20, 300) },
    { role: 'hunter', state: interrupted, interrupted: true },
  ])
  assert.equal(team.interruptedTokens, totalTokens(interrupted))
  assert.equal(team.interruptedTokens, 200 + 40 + 400)
  // the interrupted member's tokens still count toward the team total (they were spent)
  assert.equal(team.totalTokens, (100 + 20 + 300) + (200 + 40 + 400))
})

test('v7.23 aggregateTeamUsage is pure, JSON-safe and tolerant of empty/missing input', () => {
  assert.deepEqual(aggregateTeamUsage([]), { sessions: 0, totals: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }, totalTokens: 0, byRole: {}, interruptedTokens: 0 })
  assert.equal(aggregateTeamUsage(null).sessions, 0)
  const team = aggregateTeamUsage([{ role: 'lead', state: stateWith(10, 2, 30) }])
  assert.equal(JSON.stringify(team), JSON.stringify(JSON.parse(JSON.stringify(team))))
  // missing state defaults to zero rather than throwing
  assert.equal(aggregateTeamUsage([{ role: 'hunter' }]).totalTokens, 0)
})

test('v7.23 costPerFinding divides team total by confirmed findings; null when none', () => {
  const team = aggregateTeamUsage([{ role: 'lead', state: stateWith(100, 20, 300) }])
  assert.equal(costPerFinding(team, 2), team.totalTokens / 2)
  assert.equal(costPerFinding(team, 0), null)
  assert.equal(costPerFinding(team, -1), null)
  assert.equal(costPerFinding(team, 'x'), null)
})

test('v7.23 formatTeamSummary reports team total, roles, waste and cost per finding', () => {
  const team = aggregateTeamUsage([
    { role: 'lead', state: stateWith(100, 20, 300) },
    { role: 'hunter', state: stateWith(50, 10, 100), interrupted: true },
  ])
  const text = formatTeamSummary(team, 1)
  assert.match(text, /agent team/)
  assert.match(text, /interrupted-member waste/)
  assert.match(text, /hunter: 1 session/)
  assert.match(text, /cost per confirmed finding/)
  assert.match(formatTeamSummary(team, 0), /cost per confirmed finding: n\/a/)
})
