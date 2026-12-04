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

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function replacementFor(replacements: Readonly<Record<string, string>>, id: string) {
  return Object.hasOwn(replacements, id) ? replacements[id] : undefined
}

// `customModel` is free text, so match it the way a user may have typed it.
function customModelReplacement(
  replacements: Readonly<Record<string, string>>,
  value: unknown,
): string | undefined {
  if (typeof value !== "string") {
    return undefined
  }
  const id = value.trim().toLowerCase()
  if (id === "") {
    return undefined
  }
  const removed = Object.keys(replacements).find((model) => model.toLowerCase() === id)
  return removed === undefined ? undefined : replacements[removed]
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
    const replacement = customModelReplacement(replacements, model.customModel)
    if (replacement !== undefined) {
      return {
        ...provider,
        model: { ...model, model: replacement, isCustomModel: false, customModel: null },
      }
    }
  }

  const replacement =
    typeof model.model === "string" ? replacementFor(replacements, model.model) : undefined
  if (replacement !== undefined) {
    return { ...provider, model: { ...model, model: replacement } }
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
