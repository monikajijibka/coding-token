/**
 * dsh-coding-token/focus — preset-scoped focus layer for the Coding preset.
 *
 * Mounted INSIDE the `coding` preset only (so sibling presets keep their own tools
 * and prompt sections untouched). Positive tool policy, section masks and a
 * runtime progress reminder:
 *
 *  1. Keep only the positive Coding allow list (`tool-policy.js`) for inherited
 *     tools, with a legacy deny fallback when a host rejects the allow mask; the
 *     preset's own tools are not filtered by restrict. Tools registered directly
 *     in an agent scope (dsh-cua's `cua_run_code`) are also removed from the
 *     Coding SDK/program bindings by the filtered PTC root (`tool-registry.js`)
 *     and denied at execution by the guard installed here.
 *  2. Shadow a few large host prompt sections with empty text in this scope:
 *     CUA guidance, the team playbook, timeline planning, deliverable-file hints,
 *     the web-surface blurb, @file-reference hints and harness source note.
 *     The plugins stay loaded globally; only this preset's prompt gets smaller.
 *  3. Hard output budget: clamp `maxTokens` on every model request from this
 *     preset via the `agent/request` waterfall (default 32,768), because the
 *     persona's 1-2k target alone is advisory.
 */
export const name = 'coding-focus'
export const inject = ['tools', 'systemPrompt']

import { ALLOW_TOOLS, HIDDEN_PER_AGENT_TOOLS, LEGACY_DENY_TOOLS, allowedToolsForPlatform } from './tool-policy.js'

export { ALLOW_TOOLS, HIDDEN_PER_AGENT_TOOLS, LEGACY_DENY_TOOLS, allowedToolsForPlatform }

/** Legacy deny list kept only as a fallback when a host rejects the positive allow list. */
export const DENY_TOOLS = LEGACY_DENY_TOOLS

/**
 * Install the positive inherited-tool allow list. If a host rejects it because
 * an allowed name is unknown there, retry with the known subset parsed from the
 * host's diagnostic; if even that fails, fall back to the legacy deny list.
 * The execution guard is the final backstop for tools registered directly in an
 * agent scope (which tools.restrict() cannot filter).
 */
function installToolPolicy(ctx, warnOnce) {
  const wanted = allowedToolsForPlatform()
  let restricted = false
  try {
    ctx.effect(() => ctx.tools.restrict({ allow: [...wanted] }), 'coding-focus: allow only coding tools')
    restricted = true
  } catch (error) {
    warnOnce('focus allowlist', error)
  }
  if (!restricted) {
    // Older hosts (or a provider that is not registered yet) may reject the
    // positive list. The custom PTC root still filters program bindings by the
    // same ALLOW_TOOLS and the guard below denies execution, so the legacy
    // deny mask remains a safe fallback for the direct model surface.
    ctx.effect(() => ctx.tools.restrict({ deny: [...LEGACY_DENY_TOOLS] }), 'coding-focus: legacy deny fallback')
  }
  if (typeof ctx.tools.guard === 'function') {
    const allowed = new Set([...wanted, 'run_code'])
    ctx.effect(
      () => ctx.tools.guard(exec => exec && typeof exec.name === 'string' && !allowed.has(exec.name)
        ? `Coding preset: tool "${exec.name}" is not available in this preset.`
        : undefined),
      'coding-focus: tool execution guard',
    )
  }
}

/** Host prompt sections shadowed with empty text inside the Coding preset. */
export const HIDE_SECTIONS = Object.freeze([
  { name: 'computer-use:dsh-cua', order: 3000 },
  { name: 'agent-team-playbook:instructions@100', order: 100 },
  { name: 'timeline:planning', order: 120 },
  { name: 'ui:deliverable-file-references', order: 9000 },
  { name: 'app:web-surface', order: 10100 },
  { name: 'context:file-reference', order: 900 },
  { name: 'harness:source', order: 10000 },
])

/** Default hard ceiling on output tokens per model request (reasoning included). */
export const DEFAULT_MAX_OUTPUT_TOKENS = 32768

function resolveMaxOutputTokens(config) {
  const value = config?.maxOutputTokens
  return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_MAX_OUTPUT_TOKENS
}

/** Default consecutive silent tool steps before a progress reminder. */
export const DEFAULT_PROGRESS_QUIET_STEPS = 5

const PROGRESS_AFTER_SPEECH = 'Your last {n} tool steps had no visible assistant text. Before your next tool call, tell the user what you have found and what you will do next in one short chat message in the user\'s language. Honor an explicit request for silence.'
const PROGRESS_START = 'You started this turn with {n} tool steps and no visible text. Before your next tool call, tell the user in one sentence what you are doing and why, in the user\'s language. Honor an explicit request for silence.'

function resolveQuietSteps(config) {
  const value = config?.progressEverySteps
  return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_PROGRESS_QUIET_STEPS
}

/**
 * Apply the Coding-only mask.
 * @param ctx - preset-scoped Cordis context (has tools + systemPrompt).
 * @param config - optional { maxOutputTokens, progressEverySteps, progressReminder }.
 */
function createWarnOnce(ctx) {
  const seen = new Set()
  return (label, error) => {
    if (seen.has(label)) return
    seen.add(label)
    const detail = error && typeof error === 'object' && 'message' in error ? error.message : String(error)
    const message = `coding-focus: ${label} failed; falling back to host behavior: ${detail}`
    try {
      const logger = ctx?.logger
      if (logger && typeof logger.warn === 'function') logger.warn(message)
      else if (typeof console !== 'undefined' && typeof console.warn === 'function') console.warn(message)
    } catch {}
  }
}

/**
 * Apply the Coding-only mask.
 * @param ctx - preset-scoped Cordis context (has tools + systemPrompt).
 * @param config - optional { maxOutputTokens, progressEverySteps, progressReminder }.
 */
export function apply(ctx, config = {}) {
  const warnOnce = createWarnOnce(ctx)
  installToolPolicy(ctx, warnOnce)
  for (const section of HIDE_SECTIONS) {
    ctx.effect(
      () => ctx.systemPrompt.section({ name: section.name, order: section.order, text: '' }),
      `coding-focus: suppress ${section.name}`,
    )
  }
  // `computer-use:dsh-cua` is registered at per-agent scope (nearer than this
  // preset), so a same-name section here cannot shadow it. Drop it from the
  // assembled prompt for agents of this preset instead.
  // Fail-open: await next() outside the guard so host errors propagate; only
  // this layer's filtering is guarded and falls back to the host assembly.
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const assembled = await next()
    try {
      const sections = assembled?.sections
      if (!Array.isArray(sections)) throw new TypeError('assembled.sections is not an array')
      return {
        ...assembled,
        sections: sections.filter(section => !HIDE_SECTIONS.some(hidden => hidden.name === section?.name)),
      }
    } catch (error) {
      warnOnce('system-prompt/assemble filter', error)
      return assembled
    }
  })
  // Hard output ceiling: the prompt budget is advisory, so clamp every request
  // from this preset's agents. DSH treats maxTokens as the per-response cap
  // (reasoning included); the loop reports finish kind `max-tokens` when hit.
  // Fail-open: a failure in this layer's cap returns the host callConfig as-is.
  const maxOutputTokens = resolveMaxOutputTokens(config)
  ctx.on('agent/request', async (_context, next) => {
    const callConfig = await next()
    try {
      const current = callConfig?.maxTokens
      const capped = typeof current === 'number' && current > 0
        ? Math.min(current, maxOutputTokens)
        : maxOutputTokens
      return { ...callConfig, maxTokens: capped }
    } catch (error) {
      warnOnce('agent/request cap', error)
      return callConfig
    }
  })
  // Runtime progress reminder: models often ignore the persona's periodic
  // update request and stay silent through many tool steps. Track silent tool
  // steps from durable assistant messages and surface a runtime-context
  // reminder once the streak reaches progressEverySteps; any visible text or a
  // turn boundary clears the streak. Tracking/reminder failures are isolated
  // from the host event loop and never throw from the per-request text hook.
  if (config?.progressReminder !== false) {
    const quietSteps = resolveQuietSteps(config)
    const progress = new WeakMap()
    ctx.on('session/event', (session, event) => {
      try {
        if (event?.type === 'turn/start' || event?.type === 'turn/end') {
          progress.delete(session)
          return
        }
        if (event?.type !== 'assistant/message') return
        const blocks = event.data?.message?.content
        if (!Array.isArray(blocks)) return
        const row = progress.get(session) ?? { silent: 0, spoke: false }
        if (blocks.some(block => block?.type === 'text' && typeof block.text === 'string' && block.text.trim().length > 0)) {
          progress.set(session, { silent: 0, spoke: true })
        } else if (blocks.some(block => block?.type === 'tool-call')) {
          progress.set(session, { ...row, silent: Math.min(quietSteps, row.silent + 1) })
        }
      } catch (error) {
        warnOnce('progress tracking', error)
      }
    })
    ctx.systemPrompt.context({
      name: 'coding:progress-reminder',
      order: 123,
      text: (context) => {
        try {
          const agent = context?.agent
          const row = agent === undefined ? undefined : progress.get(agent.session)
          if (row === undefined || row.silent < quietSteps) return ''
          return (row.spoke ? PROGRESS_AFTER_SPEECH : PROGRESS_START).replace('{n}', String(quietSteps))
        } catch (error) {
          warnOnce('progress reminder context', error)
          return ''
        }
      },
    })
  }
}
