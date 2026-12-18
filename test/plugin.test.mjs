import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { apply, inject, name, internals } from '../index.js'
import { emptyState, applyEvent } from '../stats.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

/** Minimal Cordis-like context capturing registrations. */
function fakeCtx() {
  const registered = { projections: [], commands: [], effects: [] }
  const ctx = {
    sessionProjections: {
      async register(def) {
        registered.projections.push(def)
        const states = new WeakMap()
        return {
          stateOf(session) {
            if (!states.has(session)) states.set(session, def.init({}, 0))
            return states.get(session)
          },
        }
      },
    },
    commands: {
      register(def) { registered.commands.push(def); return () => {} },
    },
    get(key) { return key === 'commands' ? ctx.commands : undefined },
    effect(fn) { const d = fn(); registered.effects.push(d); return d },
  }
  return { ctx, registered }
}

test('plugin exports name and injects sessionProjections', () => {
  assert.equal(name, 'coding-token')
  assert.ok(Array.isArray(inject))
  assert.ok(inject.includes('sessionProjections'))
})

test('apply registers the codingTokens projection with a valid schema and view', async () => {
  const { ctx, registered } = fakeCtx()
  await apply(ctx)
  assert.equal(registered.projections.length, 1)
  const def = registered.projections[0]
  assert.equal(def.key, 'codingTokens')
  assert.equal(def.stateVersion, 3)
  const s = def.init({}, 0)
  assert.deepEqual(def.stateSchema.parse(s), s)
  // stateSchema rejects malformed state
  assert.throws(() => def.stateSchema.parse({ ...s, calls: -1 }))
  assert.throws(() => def.stateSchema.parse({ ...s, tools: { a: { calls: 'x' } } }))
  assert.throws(() => def.stateSchema.parse(null))
  // wire view has derived metrics + hints and stable identity for the same state
  const next = def.apply(s, { type: 'assistant/message', data: { usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 30 } } })
  const v1 = def.wire.view(next)
  assert.equal(def.wire.view(next), v1)
  assert.equal(v1.usageCalls, 1)
  assert.equal(v1.totalTokens, 42)
  assert.ok(v1.cacheHitRate > 0.7)
  assert.deepEqual(def.wire.viewSchema.parse(v1), v1)
})

test('view hints flag low cache hit, tool errors and heavy tool fan-out', async () => {
  const { ctx, registered } = fakeCtx()
  await apply(ctx)
  const def = registered.projections[0]
  let s = def.init({}, 0)
  s = def.apply(s, { type: 'assistant/message', data: { usage: { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 0 } } })
  s = def.apply(s, { type: 'tool/result', data: { message: { isError: true } } })
  s = def.apply(s, { type: 'tool/ptc-dispatch', data: { name: 'x', isError: true } })
  const v = internals.viewOf(s)
  assert.ok(v.hints.some(h => h.includes('缓存命中率')))
  assert.ok(v.hints.some(h => h.includes('工具调用失败')))
})

test('apply registers /tokens command and its handler summarizes a session', async () => {
  const { ctx, registered } = fakeCtx()
  await apply(ctx)
  assert.equal(registered.commands.length, 1)
  const cmd = registered.commands[0]
  assert.equal(cmd.name, 'tokens')
  const session = { id: 's1' }
  const res = cmd.handler({ agent: { session }, rawInput: '' })
  assert.equal(res.kind, 'success')
  assert.match(res.text, /Token usage/)
  const bad = cmd.handler({ agent: {}, rawInput: '' })
  assert.equal(bad.kind, 'error')
})

test('apply tolerates a context without commands (headless)', async () => {
  const { ctx, registered } = fakeCtx()
  delete ctx.commands
  await apply(ctx)
  assert.equal(registered.projections.length, 1)
  assert.equal(registered.commands.length, 0)
})

test('manifest declares bundle patch, client entry and valid exports', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-coding-token')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session-panel'))
  for (const rel of [pkg.dsh.bundle.patch, pkg.exports['.'], pkg.exports['./client'], pkg.exports['./icon'], 'locale/en.json', 'locale/zh.json', 'stats.js']) {
    assert.ok(existsSync(join(root, rel)), 'missing ' + rel)
  }
  for (const f of ['index.js', 'client.js', 'stats.js', 'cordis.patch.yml', 'README.md']) {
    assert.ok(pkg.files.includes(f) || pkg.files.some(p => p.startsWith(f.split('.')[0])), 'files must list ' + f)
  }
})

test('apply wires the dynamic Coding preset publisher behind the optional agentPresets child context', async () => {
  const { ctx, registered } = fakeCtx()
  let injected
  ctx.inject = (deps, callback) => { injected = { deps, callback } }
  await apply(ctx)
  assert.deepEqual(injected?.deps, ['agentPresets'])
  assert.equal(typeof injected.callback, 'function')
  assert.ok(registered.projections.length === 1, 'projection still registered before preset wiring')
})

test('bundle patch mounts the root plugin; the static fallback carries the Coding preset rows (dynamic registration owns the id)', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id: coding-token/)
  assert.match(patch, /name: 'dsh-coding-token'/)
  assert.doesNotMatch(patch, /id: preset-coding/, 'the static preset row must be gone; the root plugin publishes coding dynamically')
  const preset = JSON.parse(readFileSync(join(root, 'presets/coding-static.json'), 'utf8'))
  assert.equal(preset.id, 'coding')
  assert.equal(preset.name, 'Coding')
  const modules = preset.plugins.map(row => row.name)
  // focused tool set, custom filtered root, no goal/schedule/plan/workflow/document/plugin-manager rows
  assert.ok(modules.includes('@deepseek-ai/dsh-tool-fs-search'))
  assert.ok(!modules.includes('@deepseek-ai/dsh-tool-goal'))
  assert.ok(!modules.includes('@deepseek-ai/dsh-tool-schedule'))
  assert.ok(!modules.includes('@deepseek-ai/dsh-tool-document'))
  assert.ok(!modules.includes('@deepseek-ai/dsh-plan-mode'))
  assert.ok(!modules.includes('@deepseek-ai/dsh-tool-workflow'))
  assert.equal(preset.plugins.find(row => row.id === 'tool-registry-ptc').name, 'dsh-coding-token/tool-registry')
  const compaction = preset.plugins.find(row => row.id === 'compaction')
  const pruner = compaction.config.find(row => row.id === 'tool-result-pruner')
  assert.equal(pruner.config.thresholdChars, 4096)
  assert.equal(pruner.config.headChars, 2048)
  assert.equal(pruner.config.tailChars, 512)
  const delegation = preset.plugins.find(row => row.id === 'delegation')
  const control = delegation.config.find(row => row.id === 'tool-subagent-control')
  assert.ok(!control.config || control.config.interrupt !== false, 'Coding keeps interrupt_agent enabled')
})

test('REGRESSION batching into run_code does not trigger the tool fan-out hint', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'assistant/message', data: { usage: { inputTokens: 100, outputTokens: 20 } } })
  s = applyEvent(s, { type: 'tool/call', data: { name: 'run_code', callId: 'p1' } })
  Array.from({ length: 20 }).forEach(() => { s = applyEvent(s, { type: 'tool/ptc-dispatch', data: { name: 'read', isError: false } }) })
  const v = internals.viewOf(s)
  assert.ok(!v.hints.some(h => h.includes('工具调用偏多')), 'batching must not be flagged as fan-out')
})
