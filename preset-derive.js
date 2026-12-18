// Pure derivation of the Coding preset from the installed official PTC declaration.
//
// Official rows are cloned and inherited (renames, new rows and config changes
// included). Only the rows Coding owns are modified, removed or added:
//   - persona prefix comes from the Coding static snapshot (official module name kept)
//   - skill-filesystem keeps official dirs and appends Coding's bundled skills dir
//   - compaction tool-result pruner thresholds are the Coding values
//   - tool-subagent-control keeps interrupts enabled (official removes the override)
//   - tool-registry-ptc becomes coding-token's filtered PTC root
//   - the legacy tool-registry-ptc row's registry is replaced; coding-focus is appended
// Rows Coding deliberately does not mount (schedule, goal, plan, workflow,
// document, plugin manager/market) are excluded by id and module name.

export const EXCLUDED_IDS = Object.freeze([
  'tool-schedule',
  'command-goal',
  'tool-goal',
  'planning',
  'delegation/workflow-ptc',
  'delegation/tool-workflow',
  'tool-document',
  'tool-plugin-manager',
  'tool-plugin-market',
])

export const EXCLUDED_MODULES = Object.freeze([
  '@deepseek-ai/dsh-tool-schedule',
  '@deepseek-ai/dsh-command-goal',
  '@deepseek-ai/dsh-tool-goal',
  '@deepseek-ai/dsh-plan-mode',
  '@deepseek-ai/dsh-workflow-ptc',
  '@deepseek-ai/dsh-tool-workflow',
  '@deepseek-ai/dsh-tool-document',
  '@deepseek-ai/dsh-plugin-manager/tools',
  '@deepseek-ai/dsh-plugin-market/tools',
])

const MODULE_IDS = Object.freeze({
  persona: 'persona',
  skillFilesystem: 'skill-filesystem',
  pruner: 'tool-result-pruner',
  subagentControl: 'tool-subagent-control',
  registry: 'tool-registry-ptc',
  focus: 'coding-focus',
})

function rowId(row, parentId) {
  return parentId ? `${parentId}/${row?.id ?? ''}` : (row?.id ?? '')
}

function collectRows(rows, parentId = '', out = []) {
  for (const row of rows ?? []) {
    const id = rowId(row, parentId)
    out.push({ id, row, parentId })
    if (row?.group && Array.isArray(row.config)) collectRows(row.config, id, out)
  }
  return out
}

function findStatic(staticPreset, moduleName, id) {
  const rows = collectRows(staticPreset?.plugins)
  return rows.find(entry => entry.row?.name === moduleName)?.row ?? rows.find(entry => entry.id === id)?.row
}

function pruneExcluded(rows, parentId, report) {
  const kept = []
  for (const row of rows ?? []) {
    const id = rowId(row, parentId)
    if (EXCLUDED_IDS.includes(id) || EXCLUDED_MODULES.includes(row?.name)) {
      report.excluded.push(id + (row?.name ? ` (${row.name})` : ''))
      continue
    }
    const next = structuredClone(row)
    if (next.group && Array.isArray(next.config)) {
      next.config = pruneExcluded(next.config, id, report)
      if (next.config.length === 0) {
        report.excluded.push(id + ' (group empty)')
        continue
      }
    }
    kept.push(next)
  }
  return kept
}

function applyOwnedRows(plugins, staticPreset, report) {
  const visit = (rows, parentId = '') => {
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue
      const id = rowId(row, parentId)

      // 1. Coding persona prefix (keep the official module name even if upstream renamed it).
      if (id === MODULE_IDS.persona || row.name === '@deepseek-ai/dsh-persona') {
        const owned = findStatic(staticPreset, '@deepseek-ai/dsh-persona', 'persona')
        if (owned?.config && typeof owned.config === 'object') {
          row.config = { ...(row.config ?? {}), ...structuredClone(owned.config) }
          report.replaced.push('persona')
        }
        continue
      }

      // 2. Coding bundled skills dir appended to whatever official dirs are declared.
      if (id === MODULE_IDS.skillFilesystem || row.name === '@deepseek-ai/dsh-skill-filesystem') {
        const owned = findStatic(staticPreset, '@deepseek-ai/dsh-skill-filesystem', 'skill-filesystem')
        const ownedDirs = Array.isArray(owned?.config?.customSkillDirs) ? owned.config.customSkillDirs : []
        const current = Array.isArray(row.config?.customSkillDirs) ? row.config.customSkillDirs : []
        const seen = new Set(current.map(dir => JSON.stringify(dir)))
        const merged = [...current]
        for (const dir of ownedDirs) {
          const key = JSON.stringify(dir)
          if (!seen.has(key)) { merged.push(structuredClone(dir)); seen.add(key) }
        }
        row.config = { ...(row.config ?? {}), customSkillDirs: merged }
        report.replaced.push('skill-filesystem')
        continue
      }

      // 3. Coding compaction thresholds override official values.
      if (row.name === '@deepseek-ai/dsh-compaction-tool-result-pruner') {
        const owned = findStatic(staticPreset, '@deepseek-ai/dsh-compaction-tool-result-pruner', 'tool-result-pruner')
        if (owned?.config && typeof owned.config === 'object') {
          row.config = { ...(row.config ?? {}), ...structuredClone(owned.config) }
          report.replaced.push('tool-result-pruner')
        }
        continue
      }

      // 4. Coding keeps interrupt_agent available (official ships interrupt:false).
      if (id === MODULE_IDS.subagentControl || row.name === '@deepseek-ai/dsh-tool-subagent-control') {
        const owned = findStatic(staticPreset, '@deepseek-ai/dsh-tool-subagent-control', 'tool-subagent-control')
        const ownedConfig = owned?.config && typeof owned.config === 'object' ? owned.config : {}
        const merged = { ...(row.config ?? {}), ...structuredClone(ownedConfig) }
        if (!('interrupt' in ownedConfig)) delete merged.interrupt
        if (Object.keys(merged).length > 0) row.config = merged
        else delete row.config
        report.replaced.push('tool-subagent-control')
        continue
      }

      // 5. Coding's filtered PTC root replaces the official registry row in place.
      if (id === MODULE_IDS.registry || row.name === '@deepseek-ai/dsh-tool-registry-ptc') {
        const owned = findStatic(staticPreset, 'dsh-coding-token/tool-registry', 'tool-registry-ptc')
        row.name = owned?.name ?? 'dsh-coding-token/tool-registry'
        if (owned?.config && typeof owned.config === 'object') row.config = structuredClone(owned.config)
        report.replaced.push('tool-registry-ptc')
        continue
      }

      // 6. Owned extra row: keep the static focus row's config/module.
      if (id === MODULE_IDS.focus) {
        const owned = findStatic(staticPreset, 'dsh-coding-token/focus', 'coding-focus')
        if (owned) {
          row.name = owned.name
          if (owned.config === undefined) delete row.config
          else row.config = structuredClone(owned.config)
          report.replaced.push('coding-focus')
        }
        continue
      }

      if (row.group && Array.isArray(row.config)) visit(row.config, id)
    }
  }
  visit(plugins)
}

export function deriveCodingPreset(upstream, staticPreset) {
  if (!upstream || !Array.isArray(upstream.plugins) || upstream.plugins.length === 0) {
    throw new TypeError('official preset must have a non-empty plugins array')
  }
  if (!staticPreset || !Array.isArray(staticPreset.plugins) || staticPreset.plugins.length === 0) {
    throw new TypeError('static Coding preset snapshot must have a non-empty plugins array')
  }
  const report = {
    source: 'official',
    upstreamRows: collectRows(upstream.plugins).length,
    derivedRows: 0,
    replaced: [],
    added: [],
    excluded: [],
    skipped: [],
  }
  let plugins = pruneExcluded(upstream.plugins, '', report)
  plugins = structuredClone(plugins)
  applyOwnedRows(plugins, staticPreset, report)

  // Insert the Coding persona (front) if upstream stopped shipping a persona row.
  if (!collectRows(plugins).some(entry => entry.row?.name === '@deepseek-ai/dsh-persona')) {
    const owned = findStatic(staticPreset, '@deepseek-ai/dsh-persona', 'persona')
    if (owned) { plugins.unshift(structuredClone(owned)); report.added.push('persona') }
    else report.skipped.push('persona (missing in static snapshot too)')
  }
  // Insert owned rows that have no official counterpart (normally coding-focus; or critical owned rows omitted upstream).
  for (const owned of collectRows(staticPreset.plugins).map(entry => entry.row)) {
    if (!owned || typeof owned !== 'object' || !owned.id) continue
    const present = collectRows(plugins).some(entry => entry.id === owned.id || entry.row?.name === owned.name)
    if (present) continue
    if (owned.id === 'coding-focus' || owned.name === 'dsh-coding-token/focus'
      || owned.name === 'dsh-coding-token/tool-registry'
      || owned.name === '@deepseek-ai/dsh-skill-filesystem'
      || owned.name === '@deepseek-ai/dsh-compaction-tool-result-pruner'
      || owned.name === '@deepseek-ai/dsh-tool-subagent-control') {
      plugins.push(structuredClone(owned))
      report.added.push(owned.id ?? owned.name)
    }
  }
  report.derivedRows = collectRows(plugins).length
  const reportObject = {
    id: staticPreset.id ?? 'coding',
    ...(staticPreset.name === undefined ? {} : { name: staticPreset.name }),
    ...(staticPreset.description === undefined ? {} : { description: staticPreset.description }),
    ...(staticPreset.order === undefined ? {} : { order: staticPreset.order }),
    plugins,
  }
  return { preset: reportObject, report }
}
