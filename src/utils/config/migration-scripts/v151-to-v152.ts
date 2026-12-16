/**
 * Migration script from v151 to v152.
 *
 * Adds `chat.imageInput`: whether Chat sends images to each of the user's own
 * models, as the user set it in the provider's settings, by provider id.
 * Every config starts with none set, so each model is taken as it is known.
 *
 * Added only where it is missing: a UI context that loaded ahead of this
 * migration and saved a setting has stored it already, with the config still
 * marked v151. A config that has it is returned by identity. A `chat` that is
 * not an object is left for the schema parse that follows. Nothing synced
 * changes: the setting is new, and its default is a value nobody chose.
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
  if (isPlainObject(oldConfig.chat.imageInput)) {
    return oldConfig
  }
  return { ...oldConfig, chat: { ...oldConfig.chat, imageInput: {} } }
}
