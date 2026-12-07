/**
 * Migration script from v141 to v142
 * - Replaces the single `betaExperience.enabled` master switch with per-feature
 *   beta toggles, starting with `betaExperience.sidePanel`.
 * - Users who previously turned on `betaExperience.enabled` get `sidePanel: true`;
 *   everyone else starts with `sidePanel: false`.
 *
 * Idempotent: a config whose `betaExperience` already has the v142 shape
 * (boolean `sidePanel` and no legacy `enabled`) is returned by identity.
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

  const oldBeta = isPlainObject(oldConfig.betaExperience) ? oldConfig.betaExperience : undefined
  const hasSidePanel = typeof oldBeta?.sidePanel === "boolean"
  const hasLegacyEnabled = oldBeta ? "enabled" in oldBeta : false

  if (oldBeta && hasSidePanel && !hasLegacyEnabled) {
    return oldConfig
  }

  const sidePanel = hasSidePanel ? oldBeta.sidePanel : oldBeta?.enabled === true
  const { enabled: _legacyEnabled, ...restBeta } = oldBeta ?? {}

  return {
    ...oldConfig,
    betaExperience: {
      ...restBeta,
      sidePanel,
    },
  }
}
