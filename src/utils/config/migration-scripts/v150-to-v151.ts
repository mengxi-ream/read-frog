/**
 * Migration script from v150 to v151
 * - Adds `chat.webAccess`, whether Chat may read web pages by their address and
 *   search the web. On.
 *
 * Idempotent: a config that already has the field is returned by identity.
 *
 * IMPORTANT: The default is hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (
    !isPlainObject(oldConfig) ||
    !isPlainObject(oldConfig.chat) ||
    typeof oldConfig.chat.webAccess === "boolean"
  ) {
    return oldConfig
  }

  return {
    ...oldConfig,
    chat: { ...oldConfig.chat, webAccess: true },
  }
}
