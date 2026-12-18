import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { apply, DENY_TOOLS, ALLOW_TOOLS, HIDDEN_PER_AGENT_TOOLS, LEGACY_DENY_TOOLS, allowedToolsForPlatform, HIDE_SECTIONS, name, inject, DEFAULT_MAX_OUTPUT_TOKENS, DEFAULT_PROGRESS_QUIET_STEPS } from '../focus.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function fakeCtx() {
  const calls = { restrict: [], guard: [], sections: [], effects: [], contexts: [], warnings: [] }
  const ctx = {
    logger: { warn(...args) { calls.warnings.push(args.join(' ')) } },
    tools: {
      restrict(filter) { calls.restrict.push(filter); return () => {} },
      guard(check) { calls.guard.push(check); return () => {} },
    },
    systemPrompt: { section(section) { calls.sections.push(section); return () => {} }, context(spec) { calls.contexts.push(spec); return () => {} } },
    effect(fn) { calls.effects.push(fn()); return () => {} },
    on(event, listener) { calls.on = calls.on ?? []; calls.on.push({ event, listener }); return () => {} },
  }
  return { ctx, calls }
}

test('focus plugin exports name and requires tools + systemPrompt', () => {
  assert.equal(name, 'coding-focus')
  assert.deepEqual(inject, ['tools', 'systemPrompt'])
})

test('positive allow list keeps only coding tools; legacy deny list remains fallback only', () => {
  // The legacy list is retained for hosts that reject the positive allow list.
  assert.equal(DENY_TOOLS, LEGACY_DENY_TOOLS)
  assert.ok(LEGACY_DENY_TOOLS.length >= 60)
  for (const hostTool of ['stm32_ioc_plan', 'stm32_wave', 'stm32_wave_action', 'cg', 'lingshu_cg', 'ui_card', 'timeline_tasks', 'cua_run_code', 'see_now', 'serial_scan', 'sessions_read', 'context_compact', 'load_workspace_dependencies', 'plugin_audit', 'codebuddy_ask', 'plugin_market', 'session_send_message']) {
    assert.ok(LEGACY_DENY_TOOLS.includes(hostTool), 'legacy fallback should deny ' + hostTool)
  }
  for (const own of ['read', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'pwsh', 'bash', 'job_list', 'list_agents', 'skill', 'subagent', 'subagent_fork', 'ask_user_question', 'web_search', 'web_fetch', 'present', 'read_image', 'send_message', 'wait_agent', 'enter_worktree', 'exit_worktree', 'list_subagent_models', 'interrupt_agent']) {
    assert.ok(ALLOW_TOOLS.includes(own), 'positive list must keep coding tool ' + own)
  }
  // Everything not on the positive list is hidden by default (including the leaks from v7.17).
  for (const hidden of ['cua_run_code', 'stm32_wave', 'stm32_wave_action', 'plugin_market', 'session_send_message', 'timeline_tasks', 'ui_card', 'todo_write', 'read_mcp_resource', 'team_task_list']) {
    assert.ok(!ALLOW_TOOLS.includes(hidden), 'must not allow ' + hidden)
  }
  assert.deepEqual([...HIDDEN_PER_AGENT_TOOLS], ['cua_run_code'])
  assert.equal(ALLOW_TOOLS.length, 26)
  assert.equal(new Set(ALLOW_TOOLS).size, ALLOW_TOOLS.length)
  const win = allowedToolsForPlatform('win32')
  assert.ok(win.includes('pwsh') && !win.includes('bash'))
  const linux = allowedToolsForPlatform('linux')
  assert.ok(linux.includes('bash') && !linux.includes('pwsh'))
})

test('apply restricts tools to the positive allow list, adds the execution guard, and shadows host sections', () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  assert.equal(calls.restrict.length, 1)
  assert.deepEqual(calls.restrict[0].allow, allowedToolsForPlatform())
  assert.equal(calls.restrict[0].deny, undefined)
  assert.equal(calls.guard.length, 1)
  assert.equal(calls.guard[0]({ name: 'run_code' }), undefined)
  assert.equal(calls.guard[0]({ name: 'read' }), undefined)
  assert.match(calls.guard[0]({ name: 'cua_run_code' }), /not available in this preset/)
  assert.match(calls.guard[0]({ name: 'stm32_wave' }), /not available in this preset/)
  assert.match(calls.guard[0]({ name: 'brand_new_host_tool' }), /not available in this preset/)
  assert.equal(calls.sections.length, HIDE_SECTIONS.length)
  const names = calls.sections.map(s => s.name)
  for (const expected of ['computer-use:dsh-cua', 'agent-team-playbook:instructions@100', 'timeline:planning', 'ui:deliverable-file-references', 'app:web-surface', 'context:file-reference', 'harness:source']) {
    assert.ok(names.includes(expected), 'missing shadow ' + expected)
  }
  for (const s of calls.sections) assert.equal(s.text, '')
  // orders mirror the upstream sections
  assert.equal(calls.sections.find(s => s.name === 'computer-use:dsh-cua').order, 3000)
})

test('allowlist rejection falls back to the legacy deny mask while the execution guard still blocks leaks', () => {
  const { ctx, calls } = fakeCtx()
  const restrict = ctx.tools.restrict
  ctx.tools.restrict = filter => {
    if (filter.allow !== undefined) throw new Error('tools.restrict() names unknown inherited tool "enter_worktree"; known inherited tools: read, write')
    return restrict(filter)
  }
  apply(ctx)
  assert.equal(calls.restrict.length, 1)
  assert.equal(calls.restrict[0].allow, undefined)
  assert.deepEqual(calls.restrict[0].deny, [...LEGACY_DENY_TOOLS])
  assert.ok(calls.warnings.some(w => w.includes('focus allowlist failed')))
  assert.equal(calls.guard.length, 1)
  assert.match(calls.guard[0]({ name: 'cua_run_code' }), /not available in this preset/)
})

test('assemble listener removes hidden sections from the returned assembly', async () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const entry = (calls.on ?? []).find(e => e.event === 'system-prompt/assemble')
  assert.ok(entry, 'assemble listener registered')
  const assembly = { sections: [{ name: 'computer-use:dsh-cua', text: 'x' }, { name: 'tools:sdk', text: 'ok' }], contexts: [], variables: {}, tools: [] }
  const out = await entry.listener(assembly, {}, async () => assembly)
  assert.deepEqual(out.sections.map(s => s.name), ['tools:sdk'])
  assert.equal(assembly.sections.length, 2, 'input assembly must not be mutated')
})

test('fail-open: assemble filter falls back to the host assembly on its own failure, but host next() errors propagate', async () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const entry = (calls.on ?? []).find(e => e.event === 'system-prompt/assemble')
  const malformed = { sections: null, contexts: [], variables: {}, tools: [] }
  const out = await entry.listener(malformed, {}, async () => malformed)
  assert.equal(out, malformed, 'own filter failure must return the host assembly unchanged')
  assert.equal(calls.warnings.length, 1)
  assert.match(calls.warnings[0], /system-prompt\/assemble filter failed; falling back to host behavior: assembled\.sections is not an array/)
  const hostError = new Error('host assemble failed')
  await assert.rejects(() => entry.listener(malformed, {}, async () => { throw hostError }), error => error === hostError)
  assert.equal(calls.warnings.length, 1, 'host next() errors are not logged as an own fallback')
  // warning is emitted once per label, and the healthy path still filters afterwards
  const healthy = { sections: [{ name: 'computer-use:dsh-cua', text: 'x' }, { name: 'tools:sdk', text: 'ok' }] }
  assert.deepEqual((await entry.listener(healthy, {}, async () => healthy)).sections.map(s => s.name), ['tools:sdk'])
  assert.equal(calls.warnings.length, 1)
})

test('fail-open: agent/request cap falls back to the host callConfig on its own failure, but host next() errors propagate', async () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const entry = (calls.on ?? []).find(e => e.event === 'agent/request')
  const hostConfig = new Proxy({ provider: 'p', model: 'm' }, {
    get(target, prop, receiver) {
      if (prop === 'maxTokens') throw new Error('cap read failed')
      return Reflect.get(target, prop, receiver)
    },
  })
  const out = await entry.listener({}, async () => hostConfig)
  assert.equal(out, hostConfig, 'failed cap must return the untouched host callConfig')
  assert.equal(calls.warnings.length, 1)
  assert.match(calls.warnings[0], /agent\/request cap failed; falling back to host behavior: cap read failed/)
  const hostError = new Error('host request failed')
  await assert.rejects(() => entry.listener({}, async () => { throw hostError }), error => error === hostError)
  assert.equal(calls.warnings.length, 1)
  const ok = await entry.listener({}, async () => ({ provider: 'p', maxTokens: 999999 }))
  assert.equal(ok.maxTokens, DEFAULT_MAX_OUTPUT_TOKENS)
})

test('manifest exports ./focus and patch mounts the focus row inside the coding preset', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./focus'], './focus.js')
  assert.equal(pkg.exports['./tool-registry'], './tool-registry.js')
  for (const f of ['focus.js', 'tool-policy.js', 'tool-registry.js', 'host-runtime.js', 'preset-derive.js', 'preset-runtime.js', 'presets']) assert.ok(pkg.files.includes(f), 'files must list ' + f)
  const preset = JSON.parse(readFileSync(join(root, 'presets/coding-static.json'), 'utf8'))
  assert.equal(preset.id, 'coding')
  const focusRow = preset.plugins.find(row => row.id === 'coding-focus')
  assert.equal(focusRow.name, 'dsh-coding-token/focus')
  assert.deepEqual(focusRow.config, { maxOutputTokens: 32768, progressEverySteps: 5 })
  const registryRow = preset.plugins.find(row => row.id === 'tool-registry-ptc')
  assert.equal(registryRow.name, 'dsh-coding-token/tool-registry')
  const persona = preset.plugins.find(row => row.id === 'persona').config.prefix
  assert.match(persona, /Output budget/)
  assert.match(persona, /1-2k output tokens per step/)
  assert.match(persona, /hard-caps each step at 32,768 output tokens/)
  assert.match(persona, /No long chain-of-thought/)
  assert.match(persona, /apply_patch\/diff or path:line/)
  assert.match(persona, /Guard the context window/)
  assert.match(persona, /Prove it works/)
  assert.match(persona, /Laziness protocol/)
  assert.match(persona, /Fix root causes/)
  assert.match(persona, /Verifiable units/)
  assert.match(persona, /progress update/)
  assert.match(persona, /4-6 tool calls/)
  assert.match(persona, /runtime reminders after 5 silent tool steps/)
  assert.match(persona, /Autonomy/)
  assert.match(persona, /full rebuild\/link/)
  // v7.5 speed: delegate only when it pays, cap 2-3, JSON-only output, small work stays in main thread
  assert.match(persona, /Delegate only when it pays/)
  assert.match(persona, />=12 files or >=6 modules/)
  assert.match(persona, /at most 2-3 subagents \(subagent \/ subagent_fork\)/)
  assert.match(persona, /capped to JSON findings only \(no prose\)/)
  assert.match(persona, /smaller work: do it yourself, don't spawn/)
  assert.match(persona, /Don't re-read a subagent's scope/)
  assert.match(persona, /don't poll children repeatedly/)
  assert.match(persona, /subagent_fork/)
  assert.match(persona, /interrupt_agent/)
  assert.ok(!/Subagents are opt-in/.test(persona), 'subagents must not be opt-in only anymore')
  assert.match(persona, /conclusion first/)
  // v7.4 accuracy-focused review: evidence/quote required, no fabrication, real build output,
  // only confirmed numbered, final P0/P1 disproof pass; detailed workflow lives in the code-review skill.
  assert.match(persona, /load the code-review skill and follow its workflow/)
  assert.match(persona, /a verbatim source quote and evidence/)
  assert.match(persona, /cannot quote the source -> do not file it/)
  assert.match(persona, /'No issue' is a valid verdict; never invent defects to fill a table/)
  assert.match(persona, /Compile\/link claims need real compiler\/linker output/)
  assert.match(persona, /Number only confirmed issues/)
  assert.match(persona, /re-open each P0\/P1's cited lines and try to disprove it/)
  // v7.18: routing thresholds live only in the code-review skill; persona must not duplicate stale thresholds
  assert.match(persona, /skill owns routing\/divide-and-verify rules/)
  assert.ok(!/no subagents <=~12 files/.test(persona), 'stale routing threshold must stay out of persona')
  assert.ok(!/fast default: one agent/.test(persona), 'persona must not freeze the old fast-path default')
  assert.match(persona, /Verify only what you report; skip git history\/toolchain/)
  // v7.7: mandatory guard-bypass pass pointer
  assert.match(persona, /end with the guard-bypass pass/)
  assert.ok(!/add priority, strengths, and unverified/.test(persona), 'persona keeps the review line compact enough for the 4500 budget')
  assert.match(persona, /End with a file-to-verdict table covering every requested file/)
  assert.match(persona, /static-vs-needs-runtime-test/)
  assert.ok(!/never re-derive settled points/.test(persona), 'v7.4 removes the phrase that blocked final re-verification')
  // v7 anti-hidden-bug guardrails: negative list + declared exceptions + red->green + three-line handoff
  assert.match(persona, /No silent success/)
  assert.match(persona, /Never trade correctness for green/)
  assert.match(persona, /swallowed errors\/empty catch/)
  assert.match(persona, /deleted\/weakened assertions or skipped tests/)
  assert.match(persona, /stub\/no-op paths/)
  assert.match(persona, /silent fallbacks/)
  assert.match(persona, /sleep\/retry\/timeout masks/)
  assert.match(persona, /what it catches, why it cannot propagate, and the behavior after failure/)
  assert.match(persona, /Red before green/)
  assert.match(persona, /failing on old code, passing on new/)
  assert.match(persona, /must go red when you break the implementation/)
  assert.match(persona, /Hand off in three lines: changed \/ not changed \/ known risks and unverified items/)
  // budget applies to the de-indented persona content the model actually sees;
  // raised 4000->4500 in v7.2 for the review protocol (+~430 chars, ~110 tokens/request)
  const content = persona
  assert.ok(content.length <= 4500, 'persona content should stay within 4500 chars, got ' + content.length)
})


test('agent/request caps maxTokens at the hard ceiling without touching other controls', async () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const entry = (calls.on ?? []).find(e => e.event === 'agent/request')
  assert.ok(entry, 'agent/request listener registered')
  const base = { provider: 'minimax', model: 'MiniMax-M3.1-Flash', reasoningEffort: 'max', maxTokens: 128000, temperature: 0.2 }
  const out = await entry.listener({ turn: 1, step: 1 }, async () => base)
  assert.equal(out.maxTokens, DEFAULT_MAX_OUTPUT_TOKENS)
  assert.equal(out.provider, 'minimax')
  assert.equal(out.model, 'MiniMax-M3.1-Flash')
  assert.equal(out.reasoningEffort, 'max')
  assert.equal(out.temperature, 0.2)
  assert.equal(base.maxTokens, 128000, 'seed config must not be mutated')
  assert.equal(DEFAULT_MAX_OUTPUT_TOKENS, 32768)

  const low = await entry.listener({}, async () => ({ ...base, maxTokens: 2048 }))
  assert.equal(low.maxTokens, 2048)
  const missing = await entry.listener({}, async () => ({ provider: 'p', model: 'm' }))
  assert.equal(missing.maxTokens, DEFAULT_MAX_OUTPUT_TOKENS)
})

test('maxOutputTokens config overrides the ceiling; invalid values fall back to default', async () => {
  for (const [value, expected] of [[4096, 4096], [undefined, DEFAULT_MAX_OUTPUT_TOKENS], [0, DEFAULT_MAX_OUTPUT_TOKENS], [-1, DEFAULT_MAX_OUTPUT_TOKENS], [1.5, DEFAULT_MAX_OUTPUT_TOKENS], ['100', DEFAULT_MAX_OUTPUT_TOKENS]]) {
    const { ctx, calls } = fakeCtx()
    apply(ctx, value === undefined ? {} : { maxOutputTokens: value })
    const entry = calls.on.find(e => e.event === 'agent/request')
    const out = await entry.listener({}, async () => ({ provider: 'p', model: 'm', maxTokens: 128000 }))
    assert.equal(out.maxTokens, expected, 'config ' + String(value))
  }
})


function progressHarness(config) {
  const { ctx, calls } = fakeCtx()
  apply(ctx, config)
  const context = calls.contexts.find(c => c.name === 'coding:progress-reminder')
  const listeners = (calls.on ?? []).filter(e => e.event === 'session/event').map(e => e.listener)
  const session = {}
  const emit = (type, data) => { for (const l of listeners) l(session, { type, data }) }
  const text = () => context ? context.text({ agent: { session } }) : undefined
  const toolStep = () => emit('assistant/message', { message: { content: [{ type: 'tool-call', name: 'run_code' }] } })
  const textStep = () => emit('assistant/message', { message: { content: [{ type: 'text', text: 'progress: done reading' }] } })
  return { ctx, calls, context, listeners, emit, text, session, toolStep, textStep }
}

test('progress reminder: context exists by default, stays empty before the quiet threshold, then fires', () => {
  const h = progressHarness()
  assert.ok(h.context, 'coding:progress-reminder context registered')
  assert.equal(h.listeners.length, 1)
  assert.equal(h.context.order, 123)
  assert.equal(h.text(), '')
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS - 1; i++) h.toolStep()
  assert.equal(h.text(), '')
  h.toolStep()
  const msg = h.text()
  assert.match(msg, /started this turn with 5 tool steps and no visible text/)
  assert.match(msg, /Honor an explicit request for silence/)
})

test('progress reminder uses the after-speech wording once visible text was sent, and resets after speaking', () => {
  const h = progressHarness()
  h.textStep()
  assert.equal(h.text(), '')
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS; i++) h.toolStep()
  assert.match(h.text(), /last 5 tool steps had no visible assistant text/)
  h.textStep()
  assert.equal(h.text(), '')
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS - 1; i++) h.toolStep()
  assert.equal(h.text(), '')
})

test('progress reminder resets on turn boundaries and ignores empty text / reasoning-only messages', () => {
  const h = progressHarness()
  for (let i = 0; i < 4; i++) h.toolStep()
  h.emit('turn/end', { turn: 1 })
  h.emit('turn/start', { turn: 2 })
  for (let i = 0; i < 4; i++) h.toolStep()
  assert.equal(h.text(), '')
  h.emit('assistant/message', { message: { content: [{ type: 'reasoning', text: 'thinking' }] } })
  assert.equal(h.text(), '')
})

test('progress reminder thresholds are configurable and can be disabled', () => {
  let h = progressHarness({ progressEverySteps: 2 })
  h.toolStep(); assert.equal(h.text(), '')
  h.toolStep(); assert.match(h.text(), /started this turn with 2 tool steps/)
  h = progressHarness({ progressReminder: false })
  assert.equal(h.context, undefined)
  assert.equal(h.listeners.length, 0)
  h = progressHarness({ progressEverySteps: 0 })
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS; i++) h.toolStep()
  assert.match(h.text(), /started this turn with 5 tool steps/)
})

test('fail-open: progress tracking and reminder text never throw; the next valid events still work', () => {
  const h = progressHarness()
  const badEvent = { type: 'assistant/message', get data() { throw new Error('event data failed') } }
  assert.doesNotThrow(() => h.listeners[0](h.session, badEvent))
  assert.ok(h.calls.warnings.some(w => w.includes('progress tracking failed; falling back to host behavior: event data failed')))
  const badContext = new Proxy({}, { get() { throw new Error('context read failed') } })
  assert.equal(h.context.text(badContext), '', 'per-request reminder text must return empty string on its own failure')
  assert.ok(h.calls.warnings.some(w => w.includes('progress reminder context failed; falling back to host behavior: context read failed')))
  // Host behavior stays healthy after the isolated failures.
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS; i++) h.toolStep()
  assert.match(h.text(), /started this turn with 5 tool steps and no visible text/)
})

test('persona numbers stay in sync with focus.js defaults AND static preset config (config-drift guard)', () => {
  const preset = JSON.parse(readFileSync(join(root, 'presets/coding-static.json'), 'utf8'))
  const persona = preset.plugins.find(row => row.id === 'persona').config.prefix
  const focusRow = preset.plugins.find(row => row.id === 'coding-focus')
  const cap = persona.match(/hard-caps each step at ([\d,]+) output tokens/)
  assert.ok(cap, 'persona must state the hard output cap')
  const personaCap = Number(cap[1].replace(/,/g, ''))
  const steps = persona.match(/runtime reminders after (\d+) silent tool steps/)
  assert.ok(steps, 'persona must state the reminder threshold')
  const personaSteps = Number(steps[1])
  // three-way: persona == focus.js default == static fallback config
  assert.equal(personaCap, DEFAULT_MAX_OUTPUT_TOKENS, 'persona cap must match DEFAULT_MAX_OUTPUT_TOKENS')
  assert.equal(focusRow.config.maxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS, 'static preset config cap must match DEFAULT_MAX_OUTPUT_TOKENS')
  assert.equal(personaSteps, DEFAULT_PROGRESS_QUIET_STEPS, 'persona steps must match DEFAULT_PROGRESS_QUIET_STEPS')
  assert.equal(focusRow.config.progressEverySteps, DEFAULT_PROGRESS_QUIET_STEPS, 'static preset config steps must match DEFAULT_PROGRESS_QUIET_STEPS')
})
