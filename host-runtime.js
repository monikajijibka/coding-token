// Resolve host modules and the YAML dialect used by the installed DSH declarations.
// Mirrors the runtime's own module graph so a linked plugin installation works
// without a private node_modules copy (same strategy as dsh-deep-ptc-mode).
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

export const HOST_PACKAGE = '@deepseek-ai/dsh-web-app'

let yamlModule
let yamlFailure

export function loadYaml() {
  if (yamlModule !== undefined) return yamlModule
  try {
    yamlModule = createRequire(import.meta.url)('js-yaml')
    return yamlModule
  } catch (error) {
    yamlFailure = error
  }
  let packageFile
  try {
    packageFile = fileURLToPath(import.meta.resolve(`${HOST_PACKAGE}/package.json`))
  } catch (error) {
    throw yamlFailure ?? error
  }
  try {
    yamlModule = createRequire(packageFile)('js-yaml')
    return yamlModule
  } catch {
    // The parser may be hoisted beside the runtime package instead.
  }
  let directory = dirname(packageFile)
  while (true) {
    const candidate = join(directory, 'node_modules', 'js-yaml', 'package.json')
    if (existsSync(candidate)) {
      yamlModule = createRequire(join(directory, 'node_modules', 'package.json'))('js-yaml')
      return yamlModule
    }
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  throw yamlFailure
}

/** YAML dialect of the DSH loader: !!js scalars become { __jsExpr: text } nodes for the host to evaluate. */
export function presetSchema(yaml = loadYaml()) {
  const JsExpr = new yaml.Type('tag:yaml.org,2002:js', {
    kind: 'scalar',
    resolve: data => typeof data === 'string',
    construct: data => ({ __jsExpr: data }),
  })
  return yaml.JSON_SCHEMA.extend(JsExpr)
}

/**
 * Parse the live official runtime document (agentPresets.readDocument('ptc').content):
 * a YAML list of plugin rows, or an object carrying plugins[].
 */
export function parseOfficialPlugins(text, yaml = loadYaml()) {
  const loaded = yaml.load(text, { schema: presetSchema(yaml) })
  if (Array.isArray(loaded) && loaded.length > 0) return loaded
  if (loaded && typeof loaded === 'object' && Array.isArray(loaded.plugins) && loaded.plugins.length > 0) return loaded.plugins
  throw new Error('official ptc declaration has no plugin rows')
}

/**
 * Parse a preset patch document and return the declaration with the requested id.
 * @param {string} text - YAML source (official ptc.patch.yml or a compatible snapshot)
 * @param {string} presetId - declaration config.id to accept
 * @param {object} [yaml] - injected js-yaml module (tests)
 */
export function parsePresetPatch(text, presetId = 'ptc', yaml = loadYaml()) {
  const document = yaml.load(text, { schema: presetSchema(yaml) })
  const layers = Array.isArray(document) ? document : [document]
  for (const layer of layers) {
    const rows = layer && typeof layer === 'object' ? layer.insert : undefined
    if (!Array.isArray(rows)) continue
    for (const row of rows) {
      const config = row?.config
      if (row?.name === '@deepseek-ai/dsh-agent-preset' && config?.id === presetId && Array.isArray(config.plugins)) {
        return {
          id: config.id,
          ...(config.name === undefined ? {} : { name: config.name }),
          ...(config.description === undefined ? {} : { description: config.description }),
          ...(config.order === undefined ? {} : { order: config.order }),
          plugins: config.plugins,
        }
      }
    }
  }
  throw new Error(`preset declaration "${presetId}" not found`)
}

/**
 * Import a module from the host runtime's graph. Tries the runtime-routed bare
 * specifier first, then resolves it against the installed host package.
 */
export async function importHostModule(specifier) {
  const failures = []
  try {
    const routed = import.meta.resolve(specifier)
    return await import(routed)
  } catch (error) {
    failures.push(error)
  }
  try {
    const anchor = fileURLToPath(import.meta.resolve(`${HOST_PACKAGE}/package.json`))
    const file = createRequire(anchor).resolve(specifier)
    return await import(pathToFileURL(file).href)
  } catch (error) {
    failures.push(error)
  }
  throw new Error(`cannot load host module "${specifier}": ${failures.map(error => error?.message ?? String(error)).join(' | ')}`)
}
