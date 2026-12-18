// Coding preset's PTC root: the official PtcToolRegistry with program bindings
// filtered to the positive Coding allow list. The filter removes tools that are
// registered directly in an agent scope (notably dsh-cua's cua_run_code), which
// tools.restrict() cannot see because own contributions bypass ancestor masks.
import { allowedToolsForPlatform } from './tool-policy.js'
import { importHostModule } from './host-runtime.js'

export const name = 'coding-ptc-root'
export const inject = ['tools', 'systemPrompt', 'ptcRuntime']

/** Build a PtcToolRegistry subclass whose program bindings/SDK only expose allowed tools. */
export function createFilteredRegistryClass(Base, allowedNames = allowedToolsForPlatform()) {
  if (typeof Base !== 'function') throw new TypeError('PtcToolRegistry base must be a class')
  const allowed = new Set(allowedNames)
  return class CodingPtcToolRegistry extends Base {
    bindings(scope, toolStep) {
      const visible = super.bindings(scope, toolStep)
      return Array.isArray(visible) ? visible.filter(definition => allowed.has(definition?.name)) : visible
    }
  }
}

/** Install the filtered root from an already-loaded host module (exported for tests). */
export function installFilteredRegistry(ctx, config, module, allowedNames = allowedToolsForPlatform()) {
  const Base = module?.PtcToolRegistry ?? module?.default?.PtcToolRegistry ?? module?.default
  if (typeof Base === 'function') {
    const Registry = createFilteredRegistryClass(Base, allowedNames)
    const root = new Registry(ctx, { name: 'run_code', config: config ?? {}, host: 'bound' })
    const release = root.mountRoot()
    return { mode: 'filtered', root, release }
  }
  // Unexpected module shape: run the official plugin as declared rather than leaving the preset without a PTC root.
  const official = typeof module?.apply === 'function' ? module : module?.default
  if (official && typeof official.apply === 'function') {
    ctx.logger?.warn?.('coding-focus: filtered PTC root unavailable (unexpected host module shape); using the official PTC root unfiltered')
    official.apply(ctx, config)
    return { mode: 'official-fallback' }
  }
  throw new Error('host module @deepseek-ai/dsh-tool-registry-ptc exports no PtcToolRegistry or apply')
}

export async function apply(ctx, config = {}) {
  const module = await importHostModule('@deepseek-ai/dsh-tool-registry-ptc')
  installFilteredRegistry(ctx, config, module)
}
