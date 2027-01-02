/**
 * Migration script from v164 to v165.
 *
 * Moves saved provider configs off two models that are dropped from the
 * built-in model lists in @read-frog/providers this release, as their
 * providers shut them down in January 2027:
 * - Anthropic claude-opus-4-5, which retires on 2027-01-22
 *   (https://platform.claude.com/docs/en/about-claude/model-deprecations).
 *   Anthropic names Claude Opus 5.6 or Opus 5.5 as its replacement. It goes
 *   to Opus 5.5: the two cost the same, and Opus 5.6 answers a 400 to an
 *   organization whose data retention it does not accept, which a migration
 *   cannot know.
 * - Alibaba qwen3.5-plus, which goes offline on 2027-01-19
 *   (https://help.aliyun.com/zh/model-studio/model-depreciation). It goes to
 *   qwen3.7-plus, the current model of the same tier.
 *
 * A moved provider drops its saved `providerOptions` when they equal what
 * the app recommended for the removed model, which is what "apply
 * recommended" saves, so the replacement's own recommendation applies
 * instead. Options that differ from that recommendation in any way were set
 * by the user and are kept.
 *
 * Two shapes are moved, as in v159-to-v160:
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
  anthropic: {
    "claude-opus-4-5": "claude-opus-5-5",
  },
  alibaba: {
    "qwen3.5-plus": "qwen3.7-plus",
  },
}

// What the app recommended for each removed model when this migration was
// written (LLM_MODEL_OPTIONS, matched by model name). Opus 5.5 cannot turn
// thinking off, so Opus 4.5's would leave it thinking at its default effort.
const RECOMMENDED_OPTIONS: Readonly<Record<string, unknown>> = {
  "claude-opus-4-5": { thinking: { type: "disabled" } },
  "qwen3.5-plus": { enableThinking: false },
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
