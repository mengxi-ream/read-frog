/**
 * Migration script from v137 to v138.
 *
 * Moves saved provider configs off models that were dropped from the built-in
 * model lists because the provider has shut them down or shuts them down by
 * 2026-12-31, onto the replacement the provider names or, failing that, the
 * closest model still listed for that provider:
 * - OpenAI: gpt-5, gpt-5-mini, gpt-5-nano and gpt-5-pro shut down on
 *   2026-12-11. https://developers.openai.com/api/docs/deprecations
 * - Google: gemini-4-argon shuts down on 2026-12-15 and routes to
 *   gemini-4-carbon. gemini-2.5-pro and gemini-2.5-flash shut down on
 *   2026-12-01; v132-to-v133 moved them, but they stayed listed one more
 *   release, so they could be picked again.
 *   https://ai.google.dev/gemini-api/docs/deprecations
 * - DeepSeek: deepseek-v4-flash, for the same reason as the Gemini 2.5 ids
 *   (moved by v128-to-v129 and v132-to-v133, listed until now).
 *   https://api-docs.deepseek.com/updates
 * - Alibaba Model Studio: qwen-turbo, qwq-plus, qwen3-max, qwen3-coder-plus
 *   and DeepSeek V3, V3.1, V3.2, R1 and V4 Flash went offline in every region
 *   on 2026-10-10. https://help.aliyun.com/zh/model-studio/model-depreciation
 * - Amazon Bedrock: Claude Sonnet 4, Claude 3 Haiku, Llama 3.1 405B, the
 *   Llama 3.2 models and Cohere Command R / R+ reached end of life in every
 *   region Bedrock lists for them. Claude models go to the current Claude of
 *   the same tier, keeping the in-region or us. form; the others go to the
 *   Amazon Nova model closest in size.
 *   https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html
 * - Together AI: models removed from serverless inference (gpt-oss-120b on
 *   2026-12-09, the rest earlier) or no longer in its serverless chat table.
 *   They go to Together's named replacement or the newest model of the same
 *   family it serves, and otherwise to Qwen3.5 9B, the provider default.
 *   https://docs.together.ai/docs/deprecations
 *
 * A moved provider drops its saved `providerOptions` when they equal what
 * the app recommended for the removed model, which is what "apply
 * recommended" saves. Those options were picked for the old model and the
 * replacement may reject them (gpt-6.x has no `reasoningEffort: "minimal"`;
 * Kimi K3 and MiniMax M3.1 Flash reject the K2 thinking options), so the
 * replacement's own recommendation applies instead. Options that differ from
 * that recommendation in any way were set by the user and are kept.
 *
 * Two shapes are moved, as in v132-to-v133:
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

const REPLACEMENTS: Record<string, Readonly<Record<string, string>>> = {
  openai: {
    "gpt-5": "gpt-6.2-sol",
    "gpt-5-mini": "gpt-6.1-terra",
    "gpt-5-nano": "gpt-6-luna",
    "gpt-5-pro": "gpt-6.2-sol",
  },
  google: {
    "gemini-4-argon": "gemini-4-carbon",
    "gemini-2.5-pro": "gemini-3.8-flash",
    "gemini-2.5-flash": "gemini-3.5-flash-lite",
  },
  deepseek: {
    "deepseek-v4-flash": "deepseek-flash",
  },
  alibaba: {
    "qwen3-max": "qwen3.8-max",
    "qwen-turbo": "qwen3.8-flash",
    "qwq-plus": "qwen3.8-flash",
    "qwen3-coder-plus": "qwen3.8-flash",
    "deepseek-v4-flash": "deepseek-v4.1-flash",
    "deepseek-v3.2": "deepseek-v4.1-flash",
    "deepseek-v3.1": "deepseek-v4.1-flash",
    "deepseek-v3": "deepseek-v4.1-flash",
    "deepseek-r1": "deepseek-v4.1-flash",
  },
  bedrock: {
    "anthropic.claude-sonnet-4-20250514-v1:0": "anthropic.claude-sonnet-5-5",
    "us.anthropic.claude-sonnet-4-20250514-v1:0": "us.anthropic.claude-sonnet-5-5",
    "anthropic.claude-3-haiku-20240307-v1:0": "anthropic.claude-haiku-5-5",
    "us.anthropic.claude-3-haiku-20240307-v1:0": "us.anthropic.claude-haiku-5-5",
    "meta.llama3-1-405b-instruct-v1:0": "us.amazon.nova-pro-v1:0",
    "meta.llama3-2-1b-instruct-v1:0": "us.amazon.nova-micro-v1:0",
    "meta.llama3-2-3b-instruct-v1:0": "us.amazon.nova-micro-v1:0",
    "meta.llama3-2-11b-instruct-v1:0": "us.amazon.nova-lite-v1:0",
    "meta.llama3-2-90b-instruct-v1:0": "us.amazon.nova-pro-v1:0",
    "us.meta.llama3-2-1b-instruct-v1:0": "us.amazon.nova-micro-v1:0",
    "us.meta.llama3-2-3b-instruct-v1:0": "us.amazon.nova-micro-v1:0",
    "us.meta.llama3-2-11b-instruct-v1:0": "us.amazon.nova-lite-v1:0",
    "us.meta.llama3-2-90b-instruct-v1:0": "us.amazon.nova-pro-v1:0",
    "cohere.command-r-v1:0": "us.amazon.nova-lite-v1:0",
    "cohere.command-r-plus-v1:0": "us.amazon.nova-pro-v1:0",
  },
  togetherai: {
    "openai/gpt-oss-120b": "zai-org/GLM-5.3-Flash",
    "openai/gpt-oss-20b": "Qwen/Qwen3.5-9B",
    "moonshotai/Kimi-K2.6": "moonshotai/Kimi-K3",
    "zai-org/GLM-5.1": "zai-org/GLM-5.2",
    "deepseek-ai/DeepSeek-V4-Pro": "deepseek-ai/DeepSeek-V4.1-Flash",
    "deepseek-ai/DeepSeek-V3": "deepseek-ai/DeepSeek-V4.1-Flash",
    "MiniMaxAI/MiniMax-M2.7": "MiniMaxAI/MiniMax-M3.1-Flash",
    "Qwen/Qwen3.5-397B-A17B": "Qwen/Qwen3.7-Max",
    "Qwen/Qwen2.5-72B-Instruct-Turbo": "Qwen/Qwen3.5-9B",
    "meta-llama/Llama-3.3-70B-Instruct-Turbo": "Qwen/Qwen3.5-9B",
    "meta-llama/Meta-Llama-3.3-70B-Instruct-Turbo": "Qwen/Qwen3.5-9B",
    "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo": "Qwen/Qwen3.5-9B",
    "mistralai/Mixtral-8x22B-Instruct-v0.1": "Qwen/Qwen3.5-9B",
    "mistralai/Mistral-7B-Instruct-v0.3": "Qwen/Qwen3.5-9B",
    "databricks/dbrx-instruct": "Qwen/Qwen3.5-9B",
    "google/gemma-2b-it": "Qwen/Qwen3.5-9B",
  },
}

// What the app recommended for each removed model when this migration was
// written (LLM_MODEL_OPTIONS, matched by model name). Removed models with no
// recommendation are left out.
const RECOMMENDED_OPTIONS: Readonly<Record<string, unknown>> = {
  "gpt-5": { reasoningEffort: "minimal" },
  "gpt-5-mini": { reasoningEffort: "minimal" },
  "gpt-5-nano": { reasoningEffort: "minimal" },
  "gpt-5-pro": { reasoningEffort: "high" },
  "gemini-4-argon": { thinkingConfig: { thinkingLevel: "low", includeThoughts: false } },
  "gemini-2.5-pro": { thinkingConfig: { thinkingBudget: 0, includeThoughts: false } },
  "gemini-2.5-flash": { thinkingConfig: { thinkingBudget: 0, includeThoughts: false } },
  "deepseek-v4-flash": { thinking: { type: "disabled" } },
  "qwen3-max": { enableThinking: false },
  "qwen-turbo": { enableThinking: false },
  "qwen3-coder-plus": { enableThinking: false },
  "openai/gpt-oss-120b": { reasoningEffort: "low" },
  "openai/gpt-oss-20b": { reasoningEffort: "low" },
  "moonshotai/Kimi-K2.6": { thinking: { type: "disabled" }, reasoningHistory: "disabled" },
  "zai-org/GLM-5.1": { thinking: { type: "disabled" } },
  "deepseek-ai/DeepSeek-V4-Pro": { thinking: { type: "disabled" } },
  "MiniMaxAI/MiniMax-M2.7": { thinking: { type: "disabled" }, reasoningHistory: "disabled" },
  "Qwen/Qwen3.5-397B-A17B": { reasoningEffort: "none" },
  "Qwen/Qwen2.5-72B-Instruct-Turbo": { enableThinking: false },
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
