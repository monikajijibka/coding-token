import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { apply, DENY_TOOLS, HIDE_SECTIONS, name, inject } from '../focus.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function fakeCtx() {
  const calls = { restrict: [], sections: [], effects: [] }
  const ctx = {
    tools: { restrict(filter) { calls.restrict.push(filter); return () => {} } },
    systemPrompt: { section(section) { calls.sections.push(section); return () => {} } },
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
  assert.match(patch, /id: coding-focus\n\s+name: '@local\/dsh-coding-token\/focus'/)
  const m = patch.match(/prefix: \|\n([\s\S]*?)\n          - id: agent-instructions/)
  assert.ok(m, 'persona block not found')
  const persona = m[1]
  assert.match(persona, /Output budget/)
  assert.match(persona, /1-2k output tokens per step/)
  assert.match(persona, /No long chain-of-thought/)
  assert.match(persona, /apply_patch\/diff or path:line/)
  assert.ok(persona.length < 2000, 'persona should be shortened, got ' + persona.length)
})
