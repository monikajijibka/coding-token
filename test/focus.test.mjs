import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { apply, DENY_TOOLS, HIDE_SECTIONS, name, inject, DEFAULT_MAX_OUTPUT_TOKENS, DEFAULT_PROGRESS_QUIET_STEPS } from '../focus.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function fakeCtx() {
  const calls = { restrict: [], sections: [], effects: [], contexts: [] }
  const ctx = {
    tools: { restrict(filter) { calls.restrict.push(filter); return () => {} } },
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

test('deny list blocks host tools and never includes preset-owned tools', () => {
  assert.ok(DENY_TOOLS.length >= 60)
  for (const hostTool of ['stm32_ioc_plan', 'stm32_flash', 'cg', 'lingshu_cg', 'ui_card', 'timeline_tasks', 'cua_run_code', 'see_now', 'serial_scan', 'sessions_read', 'context_compact', 'load_workspace_dependencies', 'plugin_audit', 'codebuddy_ask']) {
    assert.ok(DENY_TOOLS.includes(hostTool), 'should deny ' + hostTool)
  }
  for (const own of ['read', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'pwsh', 'job_list', 'skill', 'subagent', 'subagent_fork', 'ask_user_question', 'todo_write', 'web_search', 'web_fetch', 'present', 'read_image', 'list_agents', 'send_message', 'wait_agent']) {
    assert.ok(!DENY_TOOLS.includes(own), 'must keep preset tool ' + own)
  }
  assert.equal(new Set(DENY_TOOLS).size, DENY_TOOLS.length)
})

test('apply restricts tools and shadows the host prompt sections with empty text', () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  assert.equal(calls.restrict.length, 1)
  assert.deepEqual(calls.restrict[0].deny, [...DENY_TOOLS])
  assert.equal(calls.restrict[0].allow, undefined)
  assert.equal(calls.sections.length, HIDE_SECTIONS.length)
  const names = calls.sections.map(s => s.name)
  for (const expected of ['computer-use:dsh-cua', 'agent-team-playbook:instructions@100', 'timeline:planning', 'ui:deliverable-file-references', 'app:web-surface', 'context:file-reference', 'harness:source']) {
    assert.ok(names.includes(expected), 'missing shadow ' + expected)
  }
  for (const s of calls.sections) assert.equal(s.text, '')
  // orders mirror the upstream sections
  assert.equal(calls.sections.find(s => s.name === 'computer-use:dsh-cua').order, 3000)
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

test('manifest exports ./focus and patch mounts the focus row inside the coding preset', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./focus'], './focus.js')
  assert.ok(pkg.files.includes('focus.js'))
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id: coding-focus\n\s+name: '@local\/dsh-coding-token\/focus'\n\s+config:\n\s+maxOutputTokens: 32768/)
  assert.match(patch, /progressEverySteps: 5/)
  const m = patch.match(/prefix: \|\n([\s\S]*?)\n          - id: agent-instructions/)
  assert.ok(m, 'persona block not found')
  const persona = m[1]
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
  assert.match(persona, /delegate to subagents \(subagent \/ subagent_fork\) in parallel/)
  assert.match(persona, /without waiting for the user to ask/)
  assert.match(persona, /subagent_fork/)
  assert.match(persona, /interrupt_agent/)
  assert.ok(!/Subagents are opt-in/.test(persona), 'subagents must not be opt-in only anymore')
  assert.match(persona, /conclusion first/)
  assert.ok(persona.length < 4800, 'persona should stay compact, got ' + persona.length)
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
