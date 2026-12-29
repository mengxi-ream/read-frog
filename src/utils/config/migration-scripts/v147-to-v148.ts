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
 * Only the model moves: `providerOptions` are kept as they are. Cloud sync
 * would bring dropped options back on a device with no newer synced change and
 * push the drop from one that has one, so keeping them is what ends the same
 * on every device, with or without sync.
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

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

// `customModel` is free text, so match it the way a user may have typed it.
function isRemovedCustomModel(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === REMOVED_MODEL
}

function migrateProvider(provider: unknown): unknown {
  if (!isObject(provider) || provider.provider !== PROVIDER_TYPE || !isObject(provider.model)) {
    return provider
  }

  const model = provider.model
  if (model.isCustomModel === true && isRemovedCustomModel(model.customModel)) {
    return {
      ...provider,
      model: { ...model, model: REPLACEMENT_MODEL, isCustomModel: false, customModel: null },
    }
  }

  if (model.model === REMOVED_MODEL) {
    return { ...provider, model: { ...model, model: REPLACEMENT_MODEL } }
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
