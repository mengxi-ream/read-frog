/**
 * Migration script from v152 to v153.
 *
 * A Built-in AI model's reasoning level was one for every use of the model
 * (`builtInAi.models[model].reasoning`, a level). It is now one per use: a
 * feature, or an AI action by its id (`reasoning`, a record of levels by use).
 * A level picked before goes to every use whose key is known here: the six
 * features a model can be picked for, and the three built-in actions. The
 * user's own AI actions have ids this script cannot know, and start from their
 * default.
 *
 * The cloud keeps the old form on records an older build wrote, so the same
 * spreading is the read conversion of the `reasoning` field of `builtin_ai_model`
 * records (`READ_CONVERSIONS` imports `spreadReasoningLevel` from here). Both
 * go by the old value alone, so a migrated device and the cloud read alike and
 * the update sends nothing.
 *
 * A model's settings that are not an object, or whose `reasoning` is neither a
 * level nor a record, are left for the schema parse that follows. A config
 * with nothing to change is returned by identity.
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

/** Every use a level picked for the whole model carried over to, frozen. */
export const REASONING_USES_V153 = [
  "pageTranslation",
  "videoSubtitles",
  "selectionTranslation",
  "inputTranslation",
  "noteSuggestion",
  "chat",
  "default-dictionary",
  "default-sentence-analysis",
  "default-improve-writing",
] as const

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

/** The old level for the whole model, as one level for each use. */
export function spreadReasoningLevel(level: string): Record<string, string> {
  return Object.fromEntries(REASONING_USES_V153.map((use) => [use, level]))
}

export function migrate(oldConfig: any): any {
  if (
    !isPlainObject(oldConfig) ||
    !isPlainObject(oldConfig.builtInAi) ||
    !isPlainObject(oldConfig.builtInAi.models)
  ) {
    return oldConfig
  }

  const entries = Object.entries(oldConfig.builtInAi.models)
  if (
    !entries.some(
      ([, settings]) => isPlainObject(settings) && typeof settings.reasoning === "string",
    )
  ) {
    return oldConfig
  }

  // fromEntries defines each key as its own property: assigned, a model id of
  // "__proto__" would set the object's prototype.
  const models = Object.fromEntries(
    entries.map(([id, settings]) =>
      isPlainObject(settings) && typeof settings.reasoning === "string"
        ? [id, { ...settings, reasoning: spreadReasoningLevel(settings.reasoning) }]
        : [id, settings],
    ),
  )
  return { ...oldConfig, builtInAi: { ...oldConfig.builtInAi, models } }
}
