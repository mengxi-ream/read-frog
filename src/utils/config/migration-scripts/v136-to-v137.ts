/**
 * Migration script from v136 to v137
 * - Adds `siteIntros.enabled`: whether cards on certain websites (ChatGPT, Claude, paper,
 *   ebook and dictionary sites) say what Read Frog can do there. On for every config, as for
 *   a fresh install.
 *
 * Idempotent: a value already stored is kept, and a config with nothing to
 * add is returned by identity.
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig)) {
    return oldConfig
  }

  const siteIntros = isPlainObject(oldConfig.siteIntros) ? oldConfig.siteIntros : {}
  if (typeof siteIntros.enabled === "boolean") {
    return oldConfig
  }

  return { ...oldConfig, siteIntros: { ...siteIntros, enabled: true } }
}
