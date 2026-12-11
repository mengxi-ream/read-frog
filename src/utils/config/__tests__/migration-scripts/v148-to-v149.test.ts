import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v148-to-v149"

function provider(
  type: string,
  model: string,
  isCustomModel = false,
  customModel = null as string | null,
) {
  return {
    id: `${type}-default`,
    name: type,
    enabled: true,
    provider: type,
    model: { model, isCustomModel, customModel },
  }
}

const MOVES: Array<[provider: string, removed: string, replacement: string]> = [
  ["openai", "gpt-5", "gpt-6.2-sol"],
  ["openai", "gpt-5-mini", "gpt-6.1-terra"],
  ["openai", "gpt-5-nano", "gpt-6-luna"],
  ["openai", "gpt-5-pro", "gpt-6.2-sol"],
  ["google", "gemini-4-argon", "gemini-4-carbon"],
  ["google", "gemini-2.5-flash-lite-preview-06-17", "gemini-3.5-flash-lite"],
  ["alibaba", "qwen3-max", "qwen3.8-max"],
  ["alibaba", "qwen-turbo", "qwen3.8-flash"],
  ["alibaba", "qwq-plus", "qwen3.8-flash"],
  ["alibaba", "qwen3-coder-plus", "qwen3.8-flash"],
  ["alibaba", "deepseek-v4-flash", "deepseek-v4.1-flash"],
  ["alibaba", "deepseek-v3.2", "deepseek-v4.1-flash"],
  ["alibaba", "deepseek-v3.1", "deepseek-v4.1-flash"],
  ["alibaba", "deepseek-v3", "deepseek-v4.1-flash"],
  ["alibaba", "deepseek-r1", "deepseek-v4.1-flash"],
  ["bedrock", "anthropic.claude-sonnet-4-20250514-v1:0", "anthropic.claude-sonnet-5-5"],
  ["bedrock", "us.anthropic.claude-sonnet-4-20250514-v1:0", "us.anthropic.claude-sonnet-5-5"],
  ["bedrock", "anthropic.claude-3-haiku-20240307-v1:0", "anthropic.claude-haiku-5-5"],
  ["bedrock", "us.anthropic.claude-3-haiku-20240307-v1:0", "us.anthropic.claude-haiku-5-5"],
  ["bedrock", "meta.llama3-1-405b-instruct-v1:0", "us.amazon.nova-pro-v1:0"],
  ["bedrock", "meta.llama3-2-1b-instruct-v1:0", "us.amazon.nova-micro-v1:0"],
  ["bedrock", "meta.llama3-2-3b-instruct-v1:0", "us.amazon.nova-micro-v1:0"],
  ["bedrock", "meta.llama3-2-11b-instruct-v1:0", "us.amazon.nova-lite-v1:0"],
  ["bedrock", "meta.llama3-2-90b-instruct-v1:0", "us.amazon.nova-pro-v1:0"],
  ["bedrock", "us.meta.llama3-2-1b-instruct-v1:0", "us.amazon.nova-micro-v1:0"],
  ["bedrock", "us.meta.llama3-2-3b-instruct-v1:0", "us.amazon.nova-micro-v1:0"],
  ["bedrock", "us.meta.llama3-2-11b-instruct-v1:0", "us.amazon.nova-lite-v1:0"],
  ["bedrock", "us.meta.llama3-2-90b-instruct-v1:0", "us.amazon.nova-pro-v1:0"],
  ["bedrock", "cohere.command-r-v1:0", "us.amazon.nova-lite-v1:0"],
  ["bedrock", "cohere.command-r-plus-v1:0", "us.amazon.nova-pro-v1:0"],
  ["togetherai", "openai/gpt-oss-120b", "zai-org/GLM-5.3-Flash"],
  ["togetherai", "openai/gpt-oss-20b", "Qwen/Qwen3.5-9B"],
  ["togetherai", "moonshotai/Kimi-K2.6", "moonshotai/Kimi-K3"],
  ["togetherai", "zai-org/GLM-5.1", "zai-org/GLM-5.2"],
  ["togetherai", "deepseek-ai/DeepSeek-V4-Pro", "deepseek-ai/DeepSeek-V4.1-Flash"],
  ["togetherai", "deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-V4.1-Flash"],
  ["togetherai", "MiniMaxAI/MiniMax-M2.7", "MiniMaxAI/MiniMax-M3.1-Flash"],
  ["togetherai", "Qwen/Qwen3.5-397B-A17B", "Qwen/Qwen3.7-Max"],
  ["togetherai", "Qwen/Qwen2.5-72B-Instruct-Turbo", "Qwen/Qwen3.5-9B"],
  ["togetherai", "meta-llama/Llama-3.3-70B-Instruct-Turbo", "Qwen/Qwen3.5-9B"],
  ["togetherai", "meta-llama/Meta-Llama-3.3-70B-Instruct-Turbo", "Qwen/Qwen3.5-9B"],
  ["togetherai", "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo", "Qwen/Qwen3.5-9B"],
  ["togetherai", "mistralai/Mixtral-8x22B-Instruct-v0.1", "Qwen/Qwen3.5-9B"],
  ["togetherai", "mistralai/Mistral-7B-Instruct-v0.3", "Qwen/Qwen3.5-9B"],
  ["togetherai", "databricks/dbrx-instruct", "Qwen/Qwen3.5-9B"],
  ["togetherai", "google/gemma-2b-it", "Qwen/Qwen3.5-9B"],
]

describe("v148-to-v149 migration", () => {
  it.each(MOVES)("moves %s off the removed %s onto %s", (type, removed, replacement) => {
    const oldConfig = { providersConfig: [provider(type, removed)] }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated.providersConfig).toEqual([provider(type, replacement)])
    expect(oldConfig).toEqual(snapshot)
  })

  // Ticking "enter custom model" copies the selected id into customModel, and requests
  // go to customModel, so a removed id parked there must not survive the migration.
  it.each(MOVES)(
    "moves %s off a custom model prefilled with the removed %s, back onto %s",
    (type, removed, replacement) => {
      const migrated = migrate({ providersConfig: [provider(type, removed, true, removed)] })

      expect(migrated.providersConfig[0].model).toEqual({
        model: replacement,
        isCustomModel: false,
        customModel: null,
      })
    },
  )

  it("matches a removed custom model however the user typed it", () => {
    const migrated = migrate({
      providersConfig: [provider("togetherai", "Qwen/Qwen3.5-9B", true, "  moonshotai/kimi-k2.6 ")],
    })

    expect(migrated.providersConfig[0].model).toEqual({
      model: "moonshotai/Kimi-K3",
      isCustomModel: false,
      customModel: null,
    })
  })

  it("rewrites the listed model but keeps a custom model the user typed", () => {
    const migrated = migrate({
      providersConfig: [provider("openai", "gpt-5-mini", true, "my-gpt-proxy")],
    })

    expect(migrated.providersConfig[0].model).toEqual({
      model: "gpt-6.1-terra",
      isCustomModel: true,
      customModel: "my-gpt-proxy",
    })
  })

  describe("saved provider options", () => {
    function withOptions(base: ReturnType<typeof provider>, providerOptions: unknown) {
      return { ...base, providerOptions }
    }

    // "Apply recommended" saves the old model's recommendation, which the replacement may
    // reject (gpt-6.x has no "minimal"), so the replacement's own recommendation takes over.
    it.each([
      ["openai", "gpt-5-mini", { reasoningEffort: "minimal" }],
      ["openai", "gpt-5-pro", { reasoningEffort: "high" }],
      [
        "google",
        "gemini-2.5-flash-lite-preview-06-17",
        { thinkingConfig: { thinkingBudget: 0, includeThoughts: false } },
      ],
      [
        "google",
        "gemini-4-argon",
        { thinkingConfig: { includeThoughts: false, thinkingLevel: "low" } },
      ],
      [
        "togetherai",
        "moonshotai/Kimi-K2.6",
        { thinking: { type: "disabled" }, reasoningHistory: "disabled" },
      ],
      [
        "togetherai",
        "MiniMaxAI/MiniMax-M2.7",
        { reasoningHistory: "disabled", thinking: { type: "disabled" } },
      ],
      ["alibaba", "qwen3-max", { enableThinking: false }],
    ] as const)("drops the recommendation saved for %s %s", (type, removed, options) => {
      const migrated = migrate({ providersConfig: [withOptions(provider(type, removed), options)] })

      expect(migrated.providersConfig[0]).not.toHaveProperty("providerOptions")
      expect(migrated.providersConfig[0].model.model).not.toBe(removed)
    })

    it("drops it on the custom-model path too", () => {
      const migrated = migrate({
        providersConfig: [
          withOptions(provider("openai", "gpt-6-luna", true, "GPT-5-nano"), {
            reasoningEffort: "minimal",
          }),
        ],
      })

      expect(migrated.providersConfig[0]).toEqual(provider("openai", "gpt-6-luna"))
    })

    it("keeps options the user changed", () => {
      const typed = [
        withOptions(provider("openai", "gpt-5-mini"), { reasoningEffort: "low" }),
        withOptions(provider("openai", "gpt-5"), {
          reasoningEffort: "minimal",
          textVerbosity: "low",
        }),
        withOptions(provider("togetherai", "moonshotai/Kimi-K2.6"), {
          thinking: { type: "enabled" },
        }),
        withOptions(provider("openai", "gpt-5-nano"), {}),
      ]

      const migrated = migrate({ providersConfig: typed })

      migrated.providersConfig.forEach((moved: any, index: number) => {
        expect(moved.providerOptions).toEqual(typed[index]!.providerOptions)
        expect(moved.model.model).not.toBe(typed[index]!.model.model)
      })
    })

    it("keeps options for a removed model that had no recommendation", () => {
      const migrated = migrate({
        providersConfig: [
          withOptions(provider("alibaba", "deepseek-v3"), { enableThinking: false }),
        ],
      })

      expect(migrated.providersConfig[0].providerOptions).toEqual({ enableThinking: false })
    })

    // With a custom model the user typed, requests went to that model, not the removed one,
    // so its options are the user's even when they happen to match.
    it("keeps options when the request target is a custom model the user typed", () => {
      const migrated = migrate({
        providersConfig: [
          withOptions(provider("openai", "gpt-5-mini", true, "my-gpt-proxy"), {
            reasoningEffort: "minimal",
          }),
        ],
      })

      expect(migrated.providersConfig[0].model.model).toBe("gpt-6.1-terra")
      expect(migrated.providersConfig[0].providerOptions).toEqual({ reasoningEffort: "minimal" })
    })

    it("leaves options alone on providers that do not move", () => {
      const kept = withOptions(provider("openai", "gpt-5.4-mini"), { reasoningEffort: "minimal" })
      const config = { providersConfig: [kept] }

      expect(migrate(config)).toBe(config)
    })
  })

  it("leaves providers on models that are still listed untouched", () => {
    const kept = [
      provider("openai", "gpt-5.1"),
      provider("openai", "gpt-4o-mini"),
      provider("google", "gemini-4-carbon"),
      provider("google", "gemini-2.5-flash-lite"),
      provider("deepseek", "deepseek-v4-pro"),
      provider("alibaba", "qwen3.5-plus"),
      provider("alibaba", "deepseek-v4.1-flash"),
      provider("alibaba", "kimi-k2.6"),
      provider("bedrock", "anthropic.claude-opus-4-1-20250805-v1:0"),
      provider("bedrock", "us.meta.llama3-3-70b-instruct-v1:0"),
      provider("togetherai", "Qwen/Qwen3.5-9B"),
      provider("togetherai", "Qwen/Qwen3.7-Max"),
      // An inactive stale customModel is not a request target.
      provider("openai", "gpt-6-luna", false, "gpt-5"),
    ]
    const moved = provider("openai", "gpt-5")

    const migrated = migrate({ providersConfig: [...kept, moved] })

    expect(migrated.providersConfig.slice(0, kept.length)).toEqual(kept)
    expect(
      migrated.providersConfig
        .slice(0, kept.length)
        .every((p: unknown, i: number) => p === kept[i]),
    ).toBe(true)
    expect(migrated.providersConfig[kept.length].model.model).toBe("gpt-6.2-sol")
  })

  it("only looks at the provider's own removed list", () => {
    // The ids are only removed for the provider they were dropped from: Azure, OpenRouter,
    // Groq, Cerebras and Fireworks still serve gpt-oss and GPT-5 ids under their own names,
    // and other hosts still serve DeepSeek V3 and Kimi K2.6.
    const config = {
      providersConfig: [
        provider("groq", "openai/gpt-oss-120b"),
        provider("cerebras", "gpt-oss-120b"),
        provider("deepinfra", "moonshotai/Kimi-K2.6"),
        provider("huggingface", "deepseek-ai/DeepSeek-V3-0324"),
        provider("moonshotai", "kimi-k2.6"),
        provider("openai-compatible", "gpt-5"),
        provider("azure", "gpt-5.1"),
        provider("deepseek", "deepseek-v3"),
        provider("google", "gpt-5"),
      ],
    }

    expect(migrate(config)).toBe(config)
  })

  it("returns the config by identity when nothing moves, including on a second run", () => {
    const config = { providersConfig: [provider("openai", "gpt-6-luna")], other: { a: 1 } }
    expect(migrate(config)).toBe(config)

    const once = migrate({ providersConfig: [provider("togetherai", "openai/gpt-oss-20b")] })
    expect(migrate(once)).toBe(once)
  })

  it("leaves malformed shapes for the schema parse", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate("x")).toBe("x")

    const noProviders = { language: {} }
    expect(migrate(noProviders)).toBe(noProviders)

    const odd = {
      providersConfig: [
        null,
        "x",
        { provider: "openai" },
        { provider: "openai", model: "gpt-5" },
        provider("constructor", "gpt-5"),
        provider("openai", "toString"),
      ],
    }
    expect(migrate(odd)).toBe(odd)
  })
})
