import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v159-to-v160"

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
  ["openai", "gpt-4o", "gpt-6-luna"],
  ["openai", "gpt-4o-mini", "gpt-6-luna"],
  ["openai", "gpt-4.1", "gpt-6-luna"],
  ["openai", "gpt-4.1-mini", "gpt-6-luna"],
  ["bedrock", "anthropic.claude-opus-4-1-20250805-v1:0", "us.anthropic.claude-opus-4-8"],
  ["bedrock", "us.anthropic.claude-opus-4-1-20250805-v1:0", "us.anthropic.claude-opus-4-8"],
  ["openrouter", "openai/gpt-4.1-mini", "openai/gpt-5.6-luna"],
  ["huggingface", "deepseek-ai/DeepSeek-R1", "Qwen/Qwen3.5-9B"],
  ["huggingface", "deepseek-ai/DeepSeek-R1-Distill-Llama-70B", "Qwen/Qwen3.5-9B"],
  ["huggingface", "Qwen/Qwen2.5-VL-7B-Instruct", "Qwen/Qwen3.5-9B"],
  ["huggingface", "moonshotai/Kimi-K2-Instruct", "Qwen/Qwen3.5-9B"],
]

describe("v159-to-v160 migration", () => {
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
      providersConfig: [provider("openai", "gpt-5.6-luna", true, "  GPT-4o-Mini ")],
    })

    expect(migrated.providersConfig[0].model).toEqual({
      model: "gpt-6-luna",
      isCustomModel: false,
      customModel: null,
    })
  })

  // A snapshot id was never on the list, so only a typed custom model can hold one, and it
  // stays the user's.
  it("keeps a typed snapshot of a removed model", () => {
    const config = {
      providersConfig: [provider("openai", "gpt-6-luna", true, "gpt-4o-2024-11-20")],
    }

    expect(migrate(config)).toBe(config)
  })

  it("rewrites the listed model but keeps a custom model the user typed", () => {
    const migrated = migrate({
      providersConfig: [provider("openai", "gpt-4o-mini", true, "my-gpt-endpoint")],
    })

    expect(migrated.providersConfig[0].model).toEqual({
      model: "gpt-6-luna",
      isCustomModel: true,
      customModel: "my-gpt-endpoint",
    })
  })

  describe("saved provider options", () => {
    function withOptions(base: ReturnType<typeof provider>, providerOptions: unknown) {
      return { ...base, providerOptions }
    }

    it("drops the recommendation saved for Hugging Face's Qwen2.5 VL", () => {
      const migrated = migrate({
        providersConfig: [
          withOptions(provider("huggingface", "Qwen/Qwen2.5-VL-7B-Instruct"), {
            enableThinking: false,
          }),
        ],
      })

      expect(migrated.providersConfig[0]).toEqual(provider("huggingface", "Qwen/Qwen3.5-9B"))
    })

    it("drops it on the custom-model path too", () => {
      const migrated = migrate({
        providersConfig: [
          withOptions(
            provider("huggingface", "Qwen/Qwen3.5-9B", true, "Qwen/Qwen2.5-VL-7B-Instruct"),
            { enableThinking: false },
          ),
        ],
      })

      expect(migrated.providersConfig[0]).toEqual(provider("huggingface", "Qwen/Qwen3.5-9B"))
    })

    it("keeps options the user changed", () => {
      const typed = [
        withOptions(provider("huggingface", "Qwen/Qwen2.5-VL-7B-Instruct"), {
          enableThinking: true,
        }),
        withOptions(provider("huggingface", "Qwen/Qwen2.5-VL-7B-Instruct"), {}),
      ]

      const migrated = migrate({ providersConfig: typed })

      migrated.providersConfig.forEach((moved: any, index: number) => {
        expect(moved.providerOptions).toEqual(typed[index]!.providerOptions)
        expect(moved.model.model).toBe("Qwen/Qwen3.5-9B")
      })
    })

    it("keeps options for a removed model that had no recommendation", () => {
      const migrated = migrate({
        providersConfig: [
          withOptions(provider("openai", "gpt-4o-mini"), { reasoningEffort: "none" }),
        ],
      })

      expect(migrated.providersConfig[0].model.model).toBe("gpt-6-luna")
      expect(migrated.providersConfig[0].providerOptions).toEqual({ reasoningEffort: "none" })
    })

    // With a custom model the user typed, requests went to that model, not the removed one,
    // so its options are the user's even when they happen to match.
    it("keeps options when the request target is a custom model the user typed", () => {
      const migrated = migrate({
        providersConfig: [
          withOptions(
            provider("huggingface", "Qwen/Qwen2.5-VL-7B-Instruct", true, "my-qwen-endpoint"),
            { enableThinking: false },
          ),
        ],
      })

      expect(migrated.providersConfig[0].model.model).toBe("Qwen/Qwen3.5-9B")
      expect(migrated.providersConfig[0].providerOptions).toEqual({ enableThinking: false })
    })
  })

  it("leaves providers on models that are still listed untouched", () => {
    const kept = [
      provider("openai", "gpt-5.1"),
      provider("bedrock", "us.anthropic.claude-opus-4-5-20251101-v1:0"),
      provider("openrouter", "google/gemma-4-31b-it:free"),
      provider("huggingface", "deepseek-ai/DeepSeek-V3.1"),
      // An inactive stale customModel is not a request target.
      provider("openai", "gpt-6-luna", false, "gpt-4o"),
    ]
    const moved = provider("openai", "gpt-4o")

    const migrated = migrate({ providersConfig: [...kept, moved] })

    expect(
      migrated.providersConfig
        .slice(0, kept.length)
        .every((p: unknown, i: number) => p === kept[i]),
    ).toBe(true)
    expect(migrated.providersConfig[kept.length].model.model).toBe("gpt-6-luna")
  })

  it("only looks at the provider's own removed list", () => {
    // Azure keeps GPT-4o and GPT-4.1 past OpenAI's date, DeepInfra forwards DeepSeek R1 to its
    // replacement, and an OpenAI-compatible relay may serve any of them.
    const config = {
      providersConfig: [
        provider("azure", "gpt-4o-mini"),
        provider("azure", "gpt-4.1-mini", true, "gpt-4.1-mini"),
        provider("deepinfra", "deepseek-ai/DeepSeek-R1"),
        provider("openai-compatible", "use-custom-model", true, "gpt-4o"),
        provider("openrouter", "google/gemma-4-31b-it:free", true, "gpt-4.1-mini"),
        provider("openai", "gpt-6-luna", true, "openai/gpt-4.1-mini"),
      ],
    }

    expect(migrate(config)).toBe(config)
  })

  it("returns the config by identity when nothing moves, including on a second run", () => {
    const config = { providersConfig: [provider("openai", "gpt-6-luna")], other: { a: 1 } }
    expect(migrate(config)).toBe(config)

    const once = migrate({ providersConfig: [provider("openrouter", "openai/gpt-4.1-mini")] })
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
        { provider: "openai", model: "gpt-4o" },
        provider("constructor", "gpt-4o"),
        provider("openai", "toString"),
      ],
    }
    expect(migrate(odd)).toBe(odd)
  })
})
