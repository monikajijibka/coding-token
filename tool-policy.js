/**
 * Tool visibility policy shared by the Coding focus layer and the filtered PTC root.
 *
 * Positive list: only these inherited tools stay visible to the Coding preset.
 * Anything new that the host/profile adds later is hidden by default until it is
 * deliberately reviewed and added here (the upstream-contract drift check
 * records the known official surface).
 */
export const ALLOW_TOOLS = Object.freeze([
  'apply_patch',
  'ask_user_question',
  'bash',
  'edit',
  'enter_worktree',
  'exit_worktree',
  'glob',
  'grep',
  'interrupt_agent',
  'job_kill',
  'job_list',
  'job_output',
  'list_agents',
  'list_subagent_models',
  'present',
  'pwsh',
  'read',
  'read_image',
  'send_message',
  'skill',
  'subagent',
  'subagent_fork',
  'wait_agent',
  'web_fetch',
  'web_search',
  'write',
])

/** Per-agent program tools that must never reach the Coding SDK or its programs. */
export const HIDDEN_PER_AGENT_TOOLS = Object.freeze(['cua_run_code'])

/**
 * Legacy deny list, kept only as a fallback if the host's tools.restrict()
 * rejects the positive allow list (for example on an older host that does not
 * know one of the allowed names). It also covers the third-party STM32 tools
 * that previously leaked through the static list.
 */
export const LEGACY_DENY_TOOLS = Object.freeze([
  'cg',
  'codebuddy_ask',
  'context_compact',
  'cua_run_code',
  'history_list',
  'history_read',
  'history_search',
  'lingshu_cg',
  'lingshu_stg',
  'load_workspace_dependencies',
  'plugin_audit',
  'plugin_audit_list',
  'plugin_market',
  'see_now',
  'serial_log',
  'serial_monitor',
  'serial_scan',
  'serial_send',
  'session_send_message',
  'sessions_list',
  'sessions_read',
  'sessions_search',
  'stg',
  'stm32_assets',
  'stm32_board_info',
  'stm32_build',
  'stm32_cache',
  'stm32_code_patch',
  'stm32_debug_eval',
  'stm32_debug_run',
  'stm32_debug_session',
  'stm32_debug_stop',
  'stm32_dfp',
  'stm32_doctor',
  'stm32_download',
  'stm32_ds_fetch',
  'stm32_ds_list',
  'stm32_ds_lookup',
  'stm32_env_install',
  'stm32_firmware_install',
  'stm32_flash',
  'stm32_generate',
  'stm32_ioc_apply',
  'stm32_ioc_inspect',
  'stm32_ioc_plan',
  'stm32_ioc_verify',
  'stm32_layout_fix',
  'stm32_part_search',
  'stm32_pdf_read',
  'stm32_project_create',
  'stm32_project_export',
  'stm32_regs_read',
  'stm32_route_plan',
  'stm32_rtt',
  'stm32_sch_check',
  'stm32_sch_pins',
  'stm32_sch_read',
  'stm32_sch_review',
  'stm32_sch_to_ioc',
  'stm32_serial',
  'stm32_watch',
  'stm32_wave',
  'stm32_wave_action',
  'timeline_pull',
  'timeline_read',
  'timeline_reply',
  'timeline_tasks',
  'timeline_tree',
  'ui_card',
])

/** Platform-specific allowed inherited tools (the preset loads pwsh on Windows, bash elsewhere). */
export function allowedToolsForPlatform(platform = process.platform) {
  return ALLOW_TOOLS.filter(name => platform === 'win32' ? name !== 'bash' : name !== 'pwsh')
}
