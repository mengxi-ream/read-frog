/**
 * Migration script from v145 to v146.
 *
 * Adds `chat.providerId`: the model the side panel's Chat runs on. Every
 * config starts on Built-in AI's Claude Haiku 5.5, as a fresh install does.
 *
 * Added only where it is missing: a UI context that loaded ahead of this
 * migration and saved a setting has stored it already, with the config still
 * marked v145. A config that has it is returned by identity.
 *
 * IMPORTANT: The provider id is hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig)) {
    return oldConfig
  }

  const chat = isPlainObject(oldConfig.chat) ? oldConfig.chat : {}
  if (typeof chat.providerId === "string" && chat.providerId !== "") {
    return oldConfig
  }

  return { ...oldConfig, chat: { ...chat, providerId: "read-frog-ai:claude-haiku-5-5" } }
}
