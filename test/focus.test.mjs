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
  for (const hostTool of ['stm32_ioc_plan', 'stm32_flash', 'cg', 'lingshu_cg', 'ui_card', 'timeline_tasks', 'cua_run_code', 'see_now', 'serial_scan', 'sessions_read', 'context_compact', 'load_workspace_dependencies', 'plugin_audit', 'codebuddy_ask', 'plugin_market', 'session_send_message']) {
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
  assert.match(patch, /id: coding-focus\n\s+name: 'dsh-coding-token\/focus'\n\s+config:\n\s+maxOutputTokens: 32768/)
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
  // v7.6 fast default: single agent up to ~12 files, verify only reported findings, skip archaeology
  assert.match(persona, /fast default: one agent; no subagents <=~12 files/)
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
  const content = persona.split('\n').map(l => l.replace(/^ {16}/, '')).join('\n')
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

test('persona numbers stay in sync with focus.js defaults AND yml config (config-drift guard)', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  const m = patch.match(/prefix: \|\n([\s\S]*?)\n          - id: agent-instructions/)
  assert.ok(m, 'persona block not found')
  const persona = m[1]
  const cap = persona.match(/hard-caps each step at ([\d,]+) output tokens/)
  assert.ok(cap, 'persona must state the hard output cap')
  const personaCap = Number(cap[1].replace(/,/g, ''))
  const steps = persona.match(/runtime reminders after (\d+) silent tool steps/)
  assert.ok(steps, 'persona must state the reminder threshold')
  const personaSteps = Number(steps[1])
  // actual coding-focus.config values in the yml (what the runtime really uses)
  const ymlCap = patch.match(/maxOutputTokens: (\d+)/)
  const ymlSteps = patch.match(/progressEverySteps: (\d+)/)
  assert.ok(ymlCap, 'yml coding-focus.config must set maxOutputTokens')
  assert.ok(ymlSteps, 'yml coding-focus.config must set progressEverySteps')
  // three-way: persona == focus.js default == yml config
  assert.equal(personaCap, DEFAULT_MAX_OUTPUT_TOKENS, 'persona cap must match DEFAULT_MAX_OUTPUT_TOKENS')
  assert.equal(Number(ymlCap[1]), DEFAULT_MAX_OUTPUT_TOKENS, 'yml config cap must match DEFAULT_MAX_OUTPUT_TOKENS')
  assert.equal(personaSteps, DEFAULT_PROGRESS_QUIET_STEPS, 'persona steps must match DEFAULT_PROGRESS_QUIET_STEPS')
  assert.equal(Number(ymlSteps[1]), DEFAULT_PROGRESS_QUIET_STEPS, 'yml config steps must match DEFAULT_PROGRESS_QUIET_STEPS')
})
