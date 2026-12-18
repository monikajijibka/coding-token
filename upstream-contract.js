#!/usr/bin/env node
// Upstream contract drift checks for coding-token (Coding v7.19).
//
// The Coding preset is derived at runtime from the installed official PTC
// declaration (bundled static fallback in presets/coding-static.json). The
// upstream snapshots and the observed surface are recorded under
// test/fixtures/upstream; this module verifies that the static fallback, the
// positive tool allow list and HIDE_SECTIONS still match that contract.
//
// CLI: node upstream-contract.js  (prints OK/FAIL; exit 1 on hard drift)
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ALLOW_TOOLS, HIDDEN_PER_AGENT_TOOLS } from './tool-policy.js'
import { HIDE_SECTIONS } from './focus.js'

const ROOT = dirname(fileURLToPath(import.meta.url))
const OFFICIAL_MODULE = /^@deepseek-ai\/[A-Za-z0-9._/-]+$/

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

/** Collect @deepseek-ai module names from a preset object (static JSON) or YAML text. */
export function collectOfficialModules(presetOrText) {
  const names = new Set()
  if (typeof presetOrText === 'string') {
    for (const match of presetOrText.matchAll(/^\s+name:\s*(?:'([^']+)'|"([^"]+)"|([^\s#]+))\s*$/gm)) {
      const name = match[1] ?? match[2] ?? match[3]
      if (OFFICIAL_MODULE.test(name)) names.add(name)
    }
    return names
  }
  const walk = value => {
    if (Array.isArray(value)) { for (const item of value) walk(item); return }
    if (!value || typeof value !== 'object') return
    if (typeof value.name === 'string' && OFFICIAL_MODULE.test(value.name)) names.add(value.name)
    for (const [key, child] of Object.entries(value)) {
      if (key !== 'name') walk(child)
    }
  }
  walk(presetOrText)
  return names
}

/**
 * @param {object} input
 * @param {object} input.staticPreset - parsed presets/coding-static.json
 * @param {string} input.ptcText - official ptc.patch.yml snapshot contents
 * @param {string} input.baseText - official dsh-base/cordis.patch.yml snapshot contents
 * @param {object} input.surface - parsed test/fixtures/upstream/surface.json
 * @param {string} [input.surfaceText] - raw surface.json text (for exact hash)
 * @param {object} input.compat - parsed compatibility.json
 * @param {string[]} [input.allowTools]
 * @param {string[]} [input.hiddenPerAgentTools]
 * @param {Array<{name:string}>} [input.hideSections]
 */
export function checkUpstreamContract({
  staticPreset,
  ptcText,
  baseText,
  surface,
  surfaceText,
  compat,
  allowTools = ALLOW_TOOLS,
  hiddenPerAgentTools = HIDDEN_PER_AGENT_TOOLS,
  hideSections = HIDE_SECTIONS,
}) {
  const errors = []
  const warnings = []
  const err = message => errors.push(message)
  const warn = message => { if (!warnings.includes(message)) warnings.push(message) }

  // 1. Snapshot integrity.
  const actualHashes = {
    ptc: sha256(ptcText),
    base: sha256(baseText),
    surface: sha256(surfaceText ?? JSON.stringify(surface, null, 2) + '\n'),
  }
  for (const key of ['ptc', 'base', 'surface']) {
    const expected = compat?.snapshots?.[key]?.sha256
    if (typeof expected !== 'string' || !expected) err(`compatibility.json is missing snapshots.${key}.sha256`)
    else if (expected !== actualHashes[key]) err(`snapshot hash mismatch for ${key}: compatibility.json says ${expected}, fixture is ${actualHashes[key]} (re-verify against the new upstream and update compatibility.json)`)
  }
  if (!compat?.sources?.preset || !compat?.sources?.base) err('compatibility.json must record sources.preset and sources.base')
  if (!compat?.verifiedUpstream) err('compatibility.json must record verifiedUpstream')
  else if (surface?.verifiedUpstream && compat.verifiedUpstream !== surface.verifiedUpstream) err(`verifiedUpstream mismatch: compatibility.json=${compat.verifiedUpstream}, surface=${surface.verifiedUpstream}`)

  // 2. Every official module referenced by the static fallback must exist upstream.
  const staticModules = collectOfficialModules(staticPreset)
  const upstreamModules = new Set([...collectOfficialModules(ptcText), ...collectOfficialModules(baseText)])
  if (upstreamModules.size === 0) err('upstream snapshots declared no @deepseek-ai modules (parser/snapshot broken)')
  if (staticModules.size === 0) err('presets/coding-static.json declared no @deepseek-ai modules (snapshot broken)')
  for (const name of [...staticModules].sort()) {
    if (!upstreamModules.has(name)) err(`presets/coding-static.json references official module "${name}" not found in the upstream ptc/base snapshots`)
  }

  // 3. Positive tool policy: official tools are either allowed, hidden per-agent, or filtered.
  const allowSet = new Set(allowTools)
  const hiddenSet = new Set(hiddenPerAgentTools)
  for (const tool of [...allowSet].sort()) {
    if (hiddenSet.has(tool)) err(`tool "${tool}" cannot be both allowed and hidden-per-agent`)
  }
  const knownTools = Array.isArray(surface?.knownOfficialTools) ? surface.knownOfficialTools : []
  const toolMap = surface?.officialToolsByHandling && typeof surface.officialToolsByHandling === 'object' ? surface.officialToolsByHandling : {}
  if (knownTools.length === 0) err('surface.knownOfficialTools is empty or missing')
  for (const tool of knownTools) {
    const expected = hiddenSet.has(tool) ? 'hidden-per-agent' : allowSet.has(tool) ? 'allowed' : 'filtered'
    if (!(tool in toolMap)) err(`surface fixture does not classify official tool "${tool}" (expected ${expected}); re-verify ALLOW_TOOLS/HIDDEN_PER_AGENT_TOOLS`)
    else if (toolMap[tool] !== expected) err(`drift for official tool "${tool}": fixture says "${toolMap[tool]}", current policy implies "${expected}"`)
  }
  const knownSet = new Set(knownTools)
  for (const tool of Object.keys(toolMap)) {
    if (!knownSet.has(tool)) err(`surface.officialToolsByHandling has "${tool}" which is not in knownOfficialTools`)
  }
  // Historical leaks must remain hidden: not allowed, or hidden per-agent.
  for (const tool of surface?.knownLegacyLeaks ?? []) {
    if (allowSet.has(tool) && !hiddenSet.has(tool)) err(`historical Coding leak "${tool}" is allowed again; keep it filtered/hidden`)
  }
  for (const tool of surface?.knownResidualVisibleTools ?? []) {
    warn(`residual visible-but-not-allowed tool: "${tool}" is recorded as still reaching the Coding SDK`)
  }
  const observed = Array.isArray(surface?.observedVisibleTools) ? surface.observedVisibleTools : []
  const expectedWindows = observed.filter(tool => allowSet.has(tool) && !hiddenSet.has(tool) && tool !== 'bash').sort()
  const recordedWindows = Array.isArray(surface?.expectedVisibleToolsWindows) ? [...surface.expectedVisibleToolsWindows].sort() : null
  if (!recordedWindows) err('surface.expectedVisibleToolsWindows must be an array (intended Windows Coding surface)')
  else if (JSON.stringify(expectedWindows) !== JSON.stringify(recordedWindows)) {
    err(`expectedVisibleToolsWindows drift: recorded [${recordedWindows.join(', ')}], current policy+observed imply [${expectedWindows.join(', ')}]`)
  }

  // 4. Official prompt sections: every hidden section needs a known origin; every official section stays classified.
  const hideNames = new Set((hideSections ?? []).map(section => section?.name).filter(Boolean))
  const officialSections = Array.isArray(surface?.knownOfficialSections) ? surface.knownOfficialSections : []
  const sectionMap = surface?.officialSectionsByHandling && typeof surface.officialSectionsByHandling === 'object' ? surface.officialSectionsByHandling : {}
  const officialSectionSet = new Set(officialSections)
  const runtimeSections = new Set(surface?.knownRuntimeSections ?? [])
  if (officialSections.length === 0) err('surface.knownOfficialSections is empty or missing')
  for (const name of officialSections) {
    const expected = hideNames.has(name) ? 'hidden' : 'visible'
    if (!(name in sectionMap)) err(`surface fixture does not classify official section "${name}" (expected ${expected}); re-verify HIDE_SECTIONS`)
    else if (sectionMap[name] !== expected) err(`drift for official section "${name}": fixture says "${sectionMap[name]}", current HIDE_SECTIONS imply "${expected}"`)
  }
  for (const name of Object.keys(sectionMap)) {
    if (!officialSectionSet.has(name)) err(`surface.officialSectionsByHandling has "${name}" which is not in knownOfficialSections`)
  }
  for (const name of hideNames) {
    if (!officialSectionSet.has(name) && !runtimeSections.has(name)) err(`HIDE_SECTIONS names "${name}" which is neither a known official section nor a recorded runtime/plugin section`)
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      staticOfficialModules: staticModules.size,
      upstreamModules: upstreamModules.size,
      knownOfficialTools: knownTools.length,
      allowTools: allowSet.size,
      hiddenPerAgentTools: hiddenSet.size,
      observedVisibleTools: observed.length,
      expectedVisibleToolsWindows: expectedWindows.length,
      hiddenSections: hideNames.size,
      officialSections: officialSections.length,
    },
  }
}

function main() {
  const compat = JSON.parse(readFileSync(join(ROOT, 'compatibility.json'), 'utf8'))
  const snapshot = key => readFileSync(join(ROOT, compat.snapshots[key].path), 'utf8')
  const surfaceText = snapshot('surface')
  const result = checkUpstreamContract({
    staticPreset: JSON.parse(readFileSync(join(ROOT, 'presets/coding-static.json'), 'utf8')),
    ptcText: snapshot('ptc'),
    baseText: snapshot('base'),
    surfaceText,
    surface: JSON.parse(surfaceText),
    compat,
  })
  const s = result.stats
  console.log(`upstream contract: ${result.ok ? 'OK' : 'FAIL'} (verifiedUpstream ${compat.verifiedUpstream}; static modules ${s.staticOfficialModules}/${s.upstreamModules}; official tools ${s.knownOfficialTools}; allow ${s.allowTools}; hidden ${s.hiddenPerAgentTools}; expected visible (win) ${s.expectedVisibleToolsWindows}; official sections ${s.officialSections}; hidden ${s.hiddenSections})`)
  for (const warning of result.warnings) console.log('  WARN ' + warning)
  for (const error of result.errors) console.error('  FAIL ' + error)
  process.exit(result.ok ? 0 : 1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
