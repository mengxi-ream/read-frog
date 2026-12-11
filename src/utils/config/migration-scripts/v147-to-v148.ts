/**
 * Migration script from v147 to v148.
 *
 * Moves saved IF API providers off GPT-6 Luna, which IF API stopped serving
 * on 2026-12-09 (https://ifapi.org/api/pricing no longer lists it), onto
 * Claude Haiku 5.5, the preset's default since @read-frog/providers 0.1.4.
 * Only providers of the `ifapi` type move: OpenAI and Azure still serve
 * GPT-6 Luna.
 *
 * Two shapes are moved, as in v137-to-v138:
 * - Custom-model mode is on and `customModel` is GPT-6 Luna, as typed. Requests
 *   go to `customModel`, so the provider goes back onto the selector with
 *   Claude Haiku 5.5 (`isCustomModel: false`, `customModel: null`).
 * - Otherwise, `model.model` is GPT-6 Luna. Only that field is rewritten,
 *   whatever `isCustomModel` says, because the schema validates it against the
 *   model list even when a custom model is in use. A custom model the user
 *   typed that is not GPT-6 Luna is kept.
 *
 * A moved provider drops its saved `providerOptions` when they equal what
 * "apply recommended" saved for GPT-6 Luna (`{ reasoningEffort: "medium" }`):
 * those were picked for Luna, and Claude Haiku 5.5's own recommendation then
 * applies. Any other options were set by the user, or by the preset, which
 * turns reasoning off (`{ reasoning_effort: "none" }`) and does so for Claude
 * Haiku 5.5 on IF API too: they are kept.
 *
 * A config with nothing to move (including a second run) is returned by
 * identity. Malformed shapes are left for the schema parse that follows.
 *
 * Cloud sync reads the cloud's old model the same way (READ_CONVERSIONS in
 * `src/utils/config-sync/read-conversions.ts`), with no `releasedAt`: a model
 * the provider no longer serves moves whenever it was written (SYNC.md,
 * "Moving providers off a removed model").
 *
 * IMPORTANT: This is a frozen snapshot. All ids are hardcoded inline; it
 * imports nothing from the evolving application code.
 */

const PROVIDER_TYPE = "ifapi"
const REMOVED_MODEL = "gpt-6-luna"
const REPLACEMENT_MODEL = "claude-haiku-5-5"
// What the app recommended for GPT-6 Luna when this migration was written
// (LLM_MODEL_OPTIONS in @read-frog/providers, matched by model name).
const REMOVED_MODEL_RECOMMENDED_OPTIONS = { reasoningEffort: "medium" }

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

// Structural equality for JSON values, ignoring key order.
function isSameJson(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => isSameJson(item, b[index]))
    )
  }
  if (!isObject(a) || !isObject(b)) {
    return false
  }
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && isSameJson(a[key], b[key]))
  )
}

// `customModel` is free text, so match it the way a user may have typed it.
function isRemovedCustomModel(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === REMOVED_MODEL
}

// Rewrites the model. When requests went to GPT-6 Luna, also drops saved
// providerOptions that equal its recommendation; when they go to a custom model
// the user typed, its options are the user's and stay.
function withModel(
  provider: Record<string, any>,
  model: Record<string, any>,
  requestsWentToRemoved: boolean,
) {
  const moved: Record<string, any> = { ...provider, model }
  if (
    requestsWentToRemoved &&
    isSameJson(provider.providerOptions, REMOVED_MODEL_RECOMMENDED_OPTIONS)
  ) {
    delete moved.providerOptions
  }
  return moved
}

function migrateProvider(provider: unknown): unknown {
  if (!isObject(provider) || provider.provider !== PROVIDER_TYPE || !isObject(provider.model)) {
    return provider
  }

  const model = provider.model
  if (model.isCustomModel === true && isRemovedCustomModel(model.customModel)) {
    return withModel(
      provider,
      { ...model, model: REPLACEMENT_MODEL, isCustomModel: false, customModel: null },
      true,
    )
  }

  if (model.model === REMOVED_MODEL) {
    return withModel(provider, { ...model, model: REPLACEMENT_MODEL }, model.isCustomModel !== true)
  }

  return provider
}

export function migrate(oldConfig: any): any {
  if (!isObject(oldConfig) || !Array.isArray(oldConfig.providersConfig)) {
    return oldConfig
  }

  let changed = false
  const providersConfig = oldConfig.providersConfig.map((provider: unknown) => {
    const migrated = migrateProvider(provider)
    if (migrated !== provider) {
      changed = true
    }
    return migrated
  })

  return changed ? { ...oldConfig, providersConfig } : oldConfig
}
