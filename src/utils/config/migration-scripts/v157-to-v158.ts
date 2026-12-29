/**
 * Migration script from v157 to v158.
 *
 * Moves saved provider configs off models that are dropped from the built-in
 * model lists in @read-frog/providers this release, onto that provider's
 * default model:
 * - Together AI Qwen/Qwen3.7-Max, removed from Together's serverless inference
 *   on 2026-12-18 with no named replacement
 *   (https://docs.together.ai/docs/deprecations). It goes to Qwen/Qwen3.5-9B,
 *   Together's only Qwen chat model left and its default, as v137-to-v138 did
 *   for the models Together named no replacement for.
 * - OpenRouter x-ai/grok-4-fast:free, which OpenRouter no longer serves: it
 *   lists no endpoints for it (https://openrouter.ai/api/v1/models/x-ai/grok-4-fast:free/endpoints,
 *   2026-12-18), and xAI no longer lists Grok 4 Fast. It goes to
 *   google/gemma-4-31b-it:free, OpenRouter's default and also free.
 *
 * A moved provider drops its saved `providerOptions` when they equal what
 * the app recommended for the removed model, which is what "apply
 * recommended" saves, so the replacement's own recommendation applies
 * instead. Options that differ from that recommendation in any way were set
 * by the user and are kept.
 *
 * Two shapes are moved, as in v148-to-v149:
 * - Custom-model mode is on and `customModel` is a removed id. Ticking "enter
 *   custom model" copies the selected id into `customModel`, and requests go
 *   to `customModel`, so leaving it would keep calling the dead model. The
 *   provider goes back onto the selector with the replacement
 *   (`isCustomModel: false`, `customModel: null`).
 * - Otherwise, `model.model` is a removed id. Only that field is rewritten,
 *   whatever `isCustomModel` says, because the schema validates it against the
 *   model list even when a custom model is in use. A custom model the user
 *   typed that is not a removed id is kept: it may be a private deployment.
 *
 * A config with nothing to move (including a second run) is returned by
 * identity. Malformed shapes are left for the schema parse that follows.
 *
 * IMPORTANT: This is a frozen snapshot. All model ids are hardcoded inline;
 * it imports nothing from the evolving application code.
 */

// Exported for the read conversion that reads the cloud's copy of these models the same way.
export const REPLACEMENTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  togetherai: {
    "Qwen/Qwen3.7-Max": "Qwen/Qwen3.5-9B",
  },
  openrouter: {
    "x-ai/grok-4-fast:free": "google/gemma-4-31b-it:free",
  },
}

// What the app recommended for each removed model when this migration was
// written (LLM_MODEL_OPTIONS, matched by model name). Removed models with no
// recommendation are left out.
const RECOMMENDED_OPTIONS: Readonly<Record<string, unknown>> = {
  "Qwen/Qwen3.7-Max": { reasoningEffort: "none" },
}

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

// The removed id a listed `model.model` names, matched exactly.
function removedListedModel(replacements: Readonly<Record<string, string>>, value: unknown) {
  return typeof value === "string" && Object.hasOwn(replacements, value) ? value : undefined
}

// The removed id a custom model names. `customModel` is free text, so match it the way a
// user may have typed it.
function removedCustomModel(replacements: Readonly<Record<string, string>>, value: unknown) {
  if (typeof value !== "string") {
    return undefined
  }
  const id = value.trim().toLowerCase()
  if (id === "") {
    return undefined
  }
  return Object.keys(replacements).find((model) => model.toLowerCase() === id)
}

// Rewrites the model. When requests went to the removed model, also drops saved
// providerOptions that equal its recommendation; when they go to a custom model the user
// typed, its options are the user's and stay.
function withModel(
  provider: Record<string, any>,
  removed: string,
  model: Record<string, any>,
  requestsWentToRemoved: boolean,
) {
  const moved: Record<string, any> = { ...provider, model }
  const recommended = Object.hasOwn(RECOMMENDED_OPTIONS, removed)
    ? RECOMMENDED_OPTIONS[removed]
    : undefined
  if (
    requestsWentToRemoved &&
    recommended !== undefined &&
    isSameJson(provider.providerOptions, recommended)
  ) {
    delete moved.providerOptions
  }
  return moved
}

function migrateProvider(provider: unknown): unknown {
  if (
    !isObject(provider) ||
    typeof provider.provider !== "string" ||
    !Object.hasOwn(REPLACEMENTS, provider.provider) ||
    !isObject(provider.model)
  ) {
    return provider
  }

  const replacements = REPLACEMENTS[provider.provider]!
  const model = provider.model

  if (model.isCustomModel === true) {
    const removed = removedCustomModel(replacements, model.customModel)
    if (removed !== undefined) {
      return withModel(
        provider,
        removed,
        { ...model, model: replacements[removed], isCustomModel: false, customModel: null },
        true,
      )
    }
  }

  const removed = removedListedModel(replacements, model.model)
  if (removed !== undefined) {
    return withModel(
      provider,
      removed,
      { ...model, model: replacements[removed] },
      model.isCustomModel !== true,
    )
  }

  return provider
}

export function migrate(oldConfig: any): any {
  if (!isObject(oldConfig) || !Array.isArray(oldConfig.providersConfig)) {
    return oldConfig
  }

  const providersConfig = oldConfig.providersConfig.map(migrateProvider)
  if (providersConfig.every((provider, index) => provider === oldConfig.providersConfig[index])) {
    return oldConfig
  }

  return { ...oldConfig, providersConfig }
}
