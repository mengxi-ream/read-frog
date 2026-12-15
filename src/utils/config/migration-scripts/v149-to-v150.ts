/**
 * Migration script from v149 to v150.
 *
 * Adds `chat.toolPermissions`, empty: what the user chose for each of Chat's
 * tools. With nothing chosen, each tool goes by what it does: one that
 * changes or deletes the user's notes waits for them to allow each call.
 *
 * Added only where it is missing: a UI context that loaded ahead of this
 * migration and saved a choice has stored it already, with the config still
 * marked v149. A config that has it is returned by identity. A `chat` that is
 * not an object is left for the schema parse that follows.
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig) || !isPlainObject(oldConfig.chat)) {
    return oldConfig
  }
  if (isPlainObject(oldConfig.chat.toolPermissions)) {
    return oldConfig
  }
  return { ...oldConfig, chat: { ...oldConfig.chat, toolPermissions: {} } }
}
