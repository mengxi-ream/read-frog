/**
 * Migration script from v160 to v161.
 *
 * Every Built-in AI choice of Claude Sonnet 5.5 (`read-frog-ai:claude-sonnet-5-5`)
 * moves to Claude Sonnet 5.6 (`read-frog-ai:claude-sonnet-5-6`). The server
 * already runs the old id as Sonnet 5.6, and lists it only for extensions from
 * before this migration.
 *
 * The ids live in every feature's `providerId`, language detection's, Chat's,
 * every selection toolbar action's, and the Translation Hub's
 * `selectedProviderIds`, where both models can be selected and collapse into
 * one card, kept where the first of them was.
 *
 * Left as they are:
 * - `providersConfig`: the user's own Anthropic or Bedrock provider still runs
 *   Sonnet 5.5, and that is their choice.
 * - `builtInAi.models`: a model's id is its record's id in cloud sync, so levels
 *   moved to the new id would go up from every device that updates. Sonnet 5.6
 *   reads the levels picked for 5.5 instead (`src/utils/hosted-ai/reasoning.ts`).
 *
 * A config with nothing to move (including a second run) is returned by
 * identity. Malformed shapes are left for the schema parse that follows.
 *
 * IMPORTANT: The ids are hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

const SONNET_5_5_PROVIDER_ID = "read-frog-ai:claude-sonnet-5-5"

const SONNET_5_6_PROVIDER_ID = "read-frog-ai:claude-sonnet-5-6"

// Both exported for the read conversions, which read the cloud's copies the same way.
export function moveProviderId<T>(value: T): T | string {
  return value === SONNET_5_5_PROVIDER_ID ? SONNET_5_6_PROVIDER_ID : value
}

export function moveProviderIdList<T>(ids: T[]): Array<T | string> {
  const moved = ids.map(moveProviderId)
  return moved.some((id, index) => id !== ids[index]) ? [...new Set(moved)] : ids
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

/** `holder` with each key of `keys` that it has migrated, or `holder` itself when none changed. */
function migrateKeys(
  holder: unknown,
  keys: readonly string[],
  migrateValue: (value: unknown) => unknown,
): unknown {
  if (!isPlainObject(holder)) {
    return holder
  }
  let next = holder
  for (const key of keys) {
    if (!Object.hasOwn(holder, key)) continue
    const value = migrateValue(holder[key])
    if (value !== holder[key]) next = { ...next, [key]: value }
  }
  return next
}

function migrateProviderIdHolder(holder: unknown): unknown {
  return migrateKeys(holder, ["providerId"], moveProviderId)
}

/** An object whose every value holds a `providerId`. */
function migrateProviderIdHolders(holders: unknown): unknown {
  return isPlainObject(holders)
    ? migrateKeys(holders, Object.keys(holders), migrateProviderIdHolder)
    : holders
}

function migrateCustomActions(customActions: unknown): unknown {
  if (!Array.isArray(customActions)) {
    return customActions
  }
  const next = customActions.map(migrateProviderIdHolder)
  return next.some((action, index) => action !== customActions[index]) ? next : customActions
}

function migrateSelectionToolbar(selectionToolbar: unknown): unknown {
  let next = migrateKeys(selectionToolbar, ["features", "builtInActions"], migrateProviderIdHolders)
  next = migrateKeys(next, ["noteSuggestion"], migrateProviderIdHolder)
  return migrateKeys(next, ["customActions"], migrateCustomActions)
}

function migrateTranslationHub(translationHub: unknown): unknown {
  return migrateKeys(translationHub, ["selectedProviderIds"], (ids) =>
    Array.isArray(ids) ? moveProviderIdList(ids) : ids,
  )
}

export function migrate(oldConfig: any): any {
  let next = migrateKeys(
    oldConfig,
    ["pageTranslation", "videoSubtitles", "inputTranslation", "languageDetection", "chat"],
    migrateProviderIdHolder,
  )
  next = migrateKeys(next, ["selectionToolbar"], migrateSelectionToolbar)
  return migrateKeys(next, ["translationHub"], migrateTranslationHub)
}
