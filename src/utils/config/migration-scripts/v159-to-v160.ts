/**
 * Migration script from v159 to v160.
 *
 * Moves saved provider configs off models that are dropped from the built-in
 * model lists in @read-frog/providers this release:
 * - OpenAI gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini, which shut down on
 *   2027-01-14 (https://developers.openai.com/api/docs/deprecations). They go
 *   to gpt-6-luna, the replacement OpenAI names and the provider default.
 *   Azure keeps them: it sets its own dates.
 * - Amazon Bedrock Claude Opus 4.1, which reaches end of life on 2027-01-08
 *   (https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html).
 *   It goes to Claude Opus 4.8, the replacement Anthropic names. The bare id
 *   goes to the us. profile too: Bedrock takes Opus 4.8's bare id in no
 *   Region, and Opus 4.1 is only in the US Regions that profile covers.
 * - OpenRouter openai/gpt-4.1-mini, which expires there on 2027-01-14
 *   (`expiration_date` at https://openrouter.ai/api/v1/models). It goes to
 *   openai/gpt-5.6-luna, which costs less.
 * - Hugging Face deepseek-ai/DeepSeek-R1, its Llama 70B distill,
 *   Qwen/Qwen2.5-VL-7B-Instruct and moonshotai/Kimi-K2-Instruct, which no
 *   provider behind its router serves any more (`providers` is empty at
 *   https://router.huggingface.co/v1/models/<id>, 2026-12-25). They go to
 *   Qwen/Qwen3.5-9B, the provider default.
 *
 * A moved provider drops its saved `providerOptions` when they equal what
 * the app recommended for the removed model, which is what "apply
 * recommended" saves, so the replacement's own recommendation applies
 * instead. Options that differ from that recommendation in any way were set
 * by the user and are kept.
 *
 * Two shapes are moved, as in v157-to-v158:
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
  openai: {
    "gpt-4o": "gpt-6-luna",
    "gpt-4o-mini": "gpt-6-luna",
    "gpt-4.1": "gpt-6-luna",
    "gpt-4.1-mini": "gpt-6-luna",
  },
  bedrock: {
    "anthropic.claude-opus-4-1-20250805-v1:0": "us.anthropic.claude-opus-4-8",
    "us.anthropic.claude-opus-4-1-20250805-v1:0": "us.anthropic.claude-opus-4-8",
  },
  openrouter: {
    "openai/gpt-4.1-mini": "openai/gpt-5.6-luna",
  },
  huggingface: {
    "deepseek-ai/DeepSeek-R1": "Qwen/Qwen3.5-9B",
    "deepseek-ai/DeepSeek-R1-Distill-Llama-70B": "Qwen/Qwen3.5-9B",
    "Qwen/Qwen2.5-VL-7B-Instruct": "Qwen/Qwen3.5-9B",
    "moonshotai/Kimi-K2-Instruct": "Qwen/Qwen3.5-9B",
  },
}

// What the app recommended for each removed model when this migration was
// written (LLM_MODEL_OPTIONS, matched by model name). Removed models with no
// recommendation are left out.
const RECOMMENDED_OPTIONS: Readonly<Record<string, unknown>> = {
  "Qwen/Qwen2.5-VL-7B-Instruct": { enableThinking: false },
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
