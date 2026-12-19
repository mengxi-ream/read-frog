/**
 * Migration script from v158 to v159.
 *
 * Adds `connectedApps`: the apps outside Read Frog an AI action's result can
 * be saved to, as far as the settings keep them. Anki starts not connected,
 * looked for at AnkiConnect's default address. Maimemo has no entry: its
 * connection is kept with the reader's Read Frog account, not in the config.
 *
 * Added only where it is missing: a UI context that loaded ahead of this
 * migration and saved a setting has stored it already, with the config still
 * marked v158. A config that has it is returned by identity.
 *
 * IMPORTANT: The address is hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig) || isPlainObject(oldConfig.connectedApps)) {
    return oldConfig
  }

  return {
    ...oldConfig,
    connectedApps: {
      anki: { connected: false, url: "http://127.0.0.1:8765" },
    },
  }
}
