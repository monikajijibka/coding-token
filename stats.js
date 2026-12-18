/**
 * Pure, synchronous fold for the `codingTokens` session projection.
 *
 * The projection reads only durable session events:
 *   - `assistant/message` carries the step's token `usage` (inputTokens,
 *     outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens).
 *   - `tool/call` + `tool/result` pair by callId (native tools), and
 *     `tool/ptc-dispatch` settles one PTC sub-call (run_code inner call).
 *   - `compaction/prune` records a model-free prune of oversized results.
 *
 * State is plain JSON and deterministic, so a persisted checkpoint plus a
 * suffix replay equals a full replay. apply() returns the same state
 * reference for every event the unit does not care about.
 */

export const KEY = 'codingTokens'
export const STATE_VERSION = 3

/** Empty state. Kept JSON-safe (no Maps/Sets) so it can be checkpointed. */
export function emptyState() {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    usageCalls: 0,
    toolCalls: 0,
    // Inner PTC sub-calls (tools dispatched inside run_code), counted separately
    // from model-visible toolCalls so batching is not double-counted.
    ptcCalls: 0,
    toolErrors: 0,
    // Inner PTC sub-call errors, kept separate from outer toolErrors.
    ptcErrors: 0,
    tools: {},
    prunedResults: 0,
    turns: 0,
    cacheReported: false,
    // callId -> tool name for calls whose result has not arrived yet.
    // JSON-safe plain object; entries are removed when the result lands.
    pendingCalls: {},
  }
}

function num(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** Whether any token bucket was reported. Mirrors the UI stats contract. */
function reported(usage) {
  return usage !== null && typeof usage === 'object' && (
    typeof usage.inputTokens === 'number' || typeof usage.outputTokens === 'number'
    || typeof usage.cacheReadTokens === 'number' || typeof usage.cacheWriteTokens === 'number'
  )
}

function bumpTool(tools, name, isError) {
  const previous = tools[name] ?? { calls: 0, errors: 0 }
  const next = { calls: previous.calls + 1, errors: previous.errors + (isError ? 1 : 0) }
  return { ...tools, [name]: next }
}

/** Increment only the error count for an already-counted tool. */
function bumpToolError(tools, name) {
  const previous = tools[name] ?? { calls: 0, errors: 0 }
  return { ...tools, [name]: { calls: previous.calls, errors: previous.errors + 1 } }
}

/** Remove one pending call without mutating the previous object. */
function dropPending(pending, callId) {
  if (!(callId in pending)) return pending
  const next = { ...pending }
  delete next[callId]
  return next
}

/**
 * Pure transition. Returns the SAME reference for unrelated events.
 * @param state - previous state.
 * @param event - one committed session event ({ type, data }).
 * @returns next state.
 */
export function applyEvent(state, event) {
  const type = event?.type
  const data = event?.data
  switch (type) {
    case 'assistant/message': {
      const usage = reported(data?.usage) ? data.usage : null
      if (usage === null) return state
      return {
        ...state,
        calls: state.calls + 1,
        usageCalls: state.usageCalls + 1,
        inputTokens: state.inputTokens + num(usage.inputTokens),
        outputTokens: state.outputTokens + num(usage.outputTokens),
        cacheReadTokens: state.cacheReadTokens + num(usage.cacheReadTokens),
        cacheWriteTokens: state.cacheWriteTokens + num(usage.cacheWriteTokens),
        reasoningTokens: state.reasoningTokens + num(usage.reasoningTokens),
        // Track whether the adapter reported any cache bucket at all: a
        // provider that never reports cache tokens must not read as 0% hit.
        cacheReported: state.cacheReported === true
          || typeof usage.cacheReadTokens === 'number' || typeof usage.cacheWriteTokens === 'number',
      }
    }
    case 'tool/call': {
      const name = typeof data?.name === 'string' ? data.name : 'unknown'
      const callId = typeof data?.callId === 'string' ? data.callId : null
      const pending = callId === null ? state.pendingCalls : { ...state.pendingCalls, [callId]: name }
      return { ...state, toolCalls: state.toolCalls + 1, tools: bumpTool(state.tools, name, false), pendingCalls: pending }
    }
    case 'tool/result': {
      const callId = typeof data?.message?.toolCallId === 'string' ? data.message.toolCallId : null
      const name = callId === null ? undefined : state.pendingCalls[callId]
      const pending = callId !== null && name !== undefined ? dropPending(state.pendingCalls, callId) : state.pendingCalls
      const isError = data?.message?.isError === true
      if (!isError) {
        return pending === state.pendingCalls ? state : { ...state, pendingCalls: pending }
      }
      return {
        ...state,
        toolErrors: state.toolErrors + 1,
        tools: name === undefined ? state.tools : bumpToolError(state.tools, name),
        pendingCalls: pending,
      }
    }
    case 'tool/ptc-dispatch': {
      // One settled PTC sub-call (a tool dispatched inside run_code). Count it in
      // ptcCalls/ptcErrors, NOT toolCalls/toolErrors: the outer run_code tool/call
      // already counts the model-visible invocation, so adding both would
      // double-count and make the fan-out hint penalize the batching the persona
      // encourages. Inner errors stay separate so 'N calls / M errors' is coherent.
      const name = typeof data?.name === 'string' ? data.name : 'unknown'
      const isError = data?.isError === true
      return {
        ...state,
        ptcCalls: (state.ptcCalls ?? 0) + 1,
        ptcErrors: (state.ptcErrors ?? 0) + (isError ? 1 : 0),
        tools: bumpTool(state.tools, name, isError),
      }
    }
    case 'compaction/prune': {
      return { ...state, prunedResults: state.prunedResults + 1 }
    }
    case 'turn/start': {
      return { ...state, turns: state.turns + 1 }
    }
    case 'turn/end': {
      // Abandoned calls (interrupted, never settled) must not accumulate in the
      // checkpoint across turns; drop still-pending entries at turn end.
      return Object.keys(state.pendingCalls).length === 0 ? state : { ...state, pendingCalls: {} }
    }
    default:
      return state
  }
}

/** Context tokens for one reported usage: uncached input + cache read + cache write. */
export function promptTokens(state) {
  return state.inputTokens + state.cacheReadTokens + state.cacheWriteTokens
}

/** Share of prompt tokens served from cache, in [0, 1]; null when the adapter reported no cache data. */
export function cacheHitRate(state) {
  if (state.cacheReported !== true) return null
  const total = promptTokens(state)
  if (total <= 0) return null
  return Math.min(1, state.cacheReadTokens / total)
}

/** Whole-session billable-ish total: prompt tokens + output tokens. */
export function totalTokens(state) {
  return promptTokens(state) + state.outputTokens
}

function compact(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1) + 'M'
  if (n >= 1_000) return (n / 1_000).toFixed(n >= 100_000 ? 0 : 1) + 'k'
  return String(n)
}

function pct(rate) {
  return rate === null ? 'n/a' : Math.round(rate * 1000) / 10 + '%'
}

/** Human-readable summary used by the /tokens command and tests. */
export function formatSummary(state) {
  const lines = [
    'Token usage for this session',
    `  calls: ${state.usageCalls} model responses, ${state.turns} turns`,
    `  prompt: ${compact(promptTokens(state))} (uncached ${compact(state.inputTokens)}, cache read ${compact(state.cacheReadTokens)}, cache write ${compact(state.cacheWriteTokens)})`,
    `  output: ${compact(state.outputTokens)}${state.reasoningTokens > 0 ? ` (reasoning ${compact(state.reasoningTokens)})` : ''}`,
    `  total: ${compact(totalTokens(state))} tokens; cache hit ${pct(cacheHitRate(state))}`,
    `  tools: ${state.toolCalls} calls${(state.ptcCalls ?? 0) > 0 ? ` (+${state.ptcCalls} PTC sub-calls)` : ''}, ${state.toolErrors} errors${(state.ptcErrors ?? 0) > 0 ? ` (+${state.ptcErrors} sub-call errors)` : ''}; pruned results: ${state.prunedResults}`,
  ]
  const names = Object.keys(state.tools).sort((a, b) => state.tools[b].calls - state.tools[a].calls)
  if (names.length > 0) {
    lines.push('  by tool: ' + names.slice(0, 8).map(n => `${n} ${state.tools[n].calls}${state.tools[n].errors > 0 ? ` (${state.tools[n].errors} err)` : ''}`).join(', '))
  }
  return lines.join('\n')
}

/**
 * v7.23 team-level token aggregation (pure, synchronous, JSON-safe).
 *
 * The `codingTokens` projection folds ONE session. Hunters and verifiers run in
 * separate child sessions, so a parent-only total under-reports a divide-and-verify
 * review. This helper combines already-collected per-session states into a team
 * total, a per-role breakdown, and the tokens burned by interrupted members.
 *
 * Live wiring note: collecting each child session's state requires the host to expose
 * child-session usage to the parent. This function does NOT invent that API; it only
 * aggregates states handed to it. Until the host provides child usage, callers can
 * feed it the states they can observe (e.g. from session logs) and the rest is a
 * documented limitation rather than a fabricated number.
 *
 * @param members - array of { role: 'lead'|'hunter'|'verifier'|string, state, interrupted? }
 *   where `state` is a codingTokens state (or any object with the token buckets).
 */
export function aggregateTeamUsage(members) {
  const buckets = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']
  const zero = () => Object.fromEntries(buckets.map(b => [b, 0]))
  const totals = zero()
  const byRole = {}
  let interruptedTokens = 0
  let sessions = 0
  for (const m of Array.isArray(members) ? members : []) {
    const st = (m && typeof m.state === 'object' && m.state) || {}
    const role = (m && typeof m.role === 'string' && m.role.trim()) || 'lead'
    if (!byRole[role]) byRole[role] = { sessions: 0, ...zero() }
    byRole[role].sessions += 1
    sessions += 1
    for (const b of buckets) { const v = num(st[b]); totals[b] += v; byRole[role][b] += v }
    if (m && m.interrupted === true) interruptedTokens += totalTokens(st)
  }
  const total = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens + totals.outputTokens
  return { sessions, totals, totalTokens: total, byRole, interruptedTokens }
}

/** Average team tokens per confirmed finding; null when there is no confirmed finding. */
export function costPerFinding(team, confirmedFindings) {
  const n = Number(confirmedFindings)
  if (!Number.isFinite(n) || n <= 0) return null
  return team.totalTokens / n
}

/** Human-readable team summary (parent + subagents), used by reports/tests. */
export function formatTeamSummary(team, confirmedFindings) {
  const lines = [
    'Token usage for the agent team (lead + subagents)',
    `  sessions: ${team.sessions}; total: ${compact(team.totalTokens)} tokens`,
    `  prompt: uncached ${compact(team.totals.inputTokens)}, cache read ${compact(team.totals.cacheReadTokens)}, cache write ${compact(team.totals.cacheWriteTokens)}; output ${compact(team.totals.outputTokens)}`,
    `  interrupted-member waste: ${compact(team.interruptedTokens)} tokens`,
  ]
  for (const role of Object.keys(team.byRole).sort()) {
    const r = team.byRole[role]
    const t = r.inputTokens + r.cacheReadTokens + r.cacheWriteTokens + r.outputTokens
    lines.push(`  ${role}: ${r.sessions} session(s), ${compact(t)} tokens`)
  }
  const cpf = costPerFinding(team, confirmedFindings)
  lines.push(`  cost per confirmed finding: ${cpf === null ? 'n/a' : compact(Math.round(cpf)) + ' tokens'}`)
  return lines.join('\n')
}
