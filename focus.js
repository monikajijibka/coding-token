/**
 * @local/dsh-coding-token/focus — preset-scoped focus layer for the Coding preset.
 *
 * Mounted INSIDE the `coding` preset only (so sibling presets keep their own tools
 * and prompt sections untouched). Two jobs:
 *
 *  1. Restrict inherited host tools that are unrelated to coding. The PTC SDK
 *     prompt is generated from the visible tool definitions; before this layer
 *     the Coding SDK embedded 87 tools (~141k chars, dominated by stm32_*, cg,
 *     ui_card, timeline_*, cua, serial_* …). The preset's own tools stay visible
 *     because a restrict mask only filters inherited tools.
 *  2. Shadow a few large host prompt sections with empty text in this scope:
 *     CUA guidance, the team playbook, timeline planning, deliverable-file hints,
 *     the web-surface blurb, @file-reference hints and harness source note.
 *     The plugins stay loaded globally; only this preset's prompt gets smaller.
 */
export const name = 'coding-focus'
export const inject = ['tools', 'systemPrompt']

/** Host-level tools hidden from the Coding preset (inherited names only). */
export const DENY_TOOLS = Object.freeze([
  "cg",
  "codebuddy_ask",
  "context_compact",
  "cua_run_code",
  "history_list",
  "history_read",
  "history_search",
  "lingshu_cg",
  "lingshu_stg",
  "load_workspace_dependencies",
  "plugin_audit",
  "plugin_audit_list",
  "see_now",
  "serial_log",
  "serial_monitor",
  "serial_scan",
  "serial_send",
  "sessions_list",
  "sessions_read",
  "sessions_search",
  "stg",
  "stm32_assets",
  "stm32_board_info",
  "stm32_build",
  "stm32_cache",
  "stm32_code_patch",
  "stm32_debug_eval",
  "stm32_debug_run",
  "stm32_debug_session",
  "stm32_debug_stop",
  "stm32_dfp",
  "stm32_doctor",
  "stm32_download",
  "stm32_ds_fetch",
  "stm32_ds_list",
  "stm32_ds_lookup",
  "stm32_env_install",
  "stm32_firmware_install",
  "stm32_flash",
  "stm32_generate",
  "stm32_ioc_apply",
  "stm32_ioc_inspect",
  "stm32_ioc_plan",
  "stm32_ioc_verify",
  "stm32_layout_fix",
  "stm32_part_search",
  "stm32_pdf_read",
  "stm32_project_create",
  "stm32_project_export",
  "stm32_regs_read",
  "stm32_route_plan",
  "stm32_rtt",
  "stm32_sch_check",
  "stm32_sch_pins",
  "stm32_sch_read",
  "stm32_sch_review",
  "stm32_sch_to_ioc",
  "stm32_serial",
  "stm32_watch",
  "timeline_pull",
  "timeline_read",
  "timeline_reply",
  "timeline_tasks",
  "timeline_tree",
  "ui_card"
])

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

/**
 * Apply the Coding-only mask.
 * @param ctx - preset-scoped Cordis context (has tools + systemPrompt).
 */
export function apply(ctx) {
  ctx.effect(() => ctx.tools.restrict({ deny: [...DENY_TOOLS] }), 'coding-focus: hide host-level tools unrelated to coding')
  for (const section of HIDE_SECTIONS) {
    ctx.effect(
      () => ctx.systemPrompt.section({ name: section.name, order: section.order, text: '' }),
      `coding-focus: suppress ${section.name}`,
    )
  }
  // `computer-use:dsh-cua` is registered at per-agent scope (nearer than this
  // preset), so a same-name section here cannot shadow it. Drop it from the
  // assembled prompt for agents of this preset instead.
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const assembled = await next()
    return {
      ...assembled,
      sections: assembled.sections.filter(section => !HIDE_SECTIONS.some(hidden => hidden.name === section.name)),
    }
  })
}
