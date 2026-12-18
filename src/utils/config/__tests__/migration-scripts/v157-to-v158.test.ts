import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v157-to-v158"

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
  ["togetherai", "Qwen/Qwen3.7-Max", "Qwen/Qwen3.5-9B"],
  ["openrouter", "x-ai/grok-4-fast:free", "google/gemma-4-31b-it:free"],
]

describe("v157-to-v158 migration", () => {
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
      providersConfig: [provider("togetherai", "Qwen/Qwen3.5-9B", true, "  qwen/qwen3.7-max ")],
    })

    expect(migrated.providersConfig[0].model).toEqual({
      model: "Qwen/Qwen3.5-9B",
      isCustomModel: false,
      customModel: null,
    })
  })

  it("rewrites the listed model but keeps a custom model the user typed", () => {
    const migrated = migrate({
      providersConfig: [provider("openrouter", "x-ai/grok-4-fast:free", true, "x-ai/grok-4.7")],
    })

    expect(migrated.providersConfig[0].model).toEqual({
      model: "google/gemma-4-31b-it:free",
      isCustomModel: true,
      customModel: "x-ai/grok-4.7",
    })
  })

  describe("saved provider options", () => {
    function withOptions(base: ReturnType<typeof provider>, providerOptions: unknown) {
      return { ...base, providerOptions }
    }

    it("drops the recommendation saved for Together AI's Qwen3.7 Max", () => {
      const migrated = migrate({
        providersConfig: [
          withOptions(provider("togetherai", "Qwen/Qwen3.7-Max"), { reasoningEffort: "none" }),
        ],
      })

      expect(migrated.providersConfig[0]).toEqual(provider("togetherai", "Qwen/Qwen3.5-9B"))
    })

    it("drops it on the custom-model path too", () => {
      const migrated = migrate({
        providersConfig: [
          withOptions(provider("togetherai", "Qwen/Qwen3.5-9B", true, "Qwen/Qwen3.7-Max"), {
            reasoningEffort: "none",
          }),
        ],
      })

      expect(migrated.providersConfig[0]).toEqual(provider("togetherai", "Qwen/Qwen3.5-9B"))
    })

    it("keeps options the user changed", () => {
      const typed = [
        withOptions(provider("togetherai", "Qwen/Qwen3.7-Max"), { reasoningEffort: "low" }),
        withOptions(provider("togetherai", "Qwen/Qwen3.7-Max"), {}),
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
          withOptions(provider("openrouter", "x-ai/grok-4-fast:free"), {
            reasoningEffort: "none",
          }),
        ],
      })

      expect(migrated.providersConfig[0].model.model).toBe("google/gemma-4-31b-it:free")
      expect(migrated.providersConfig[0].providerOptions).toEqual({ reasoningEffort: "none" })
    })

    // With a custom model the user typed, requests went to that model, not the removed one,
    // so its options are the user's even when they happen to match.
    it("keeps options when the request target is a custom model the user typed", () => {
      const migrated = migrate({
        providersConfig: [
          withOptions(provider("togetherai", "Qwen/Qwen3.7-Max", true, "my-qwen-endpoint"), {
            reasoningEffort: "none",
          }),
        ],
      })

      expect(migrated.providersConfig[0].model.model).toBe("Qwen/Qwen3.5-9B")
      expect(migrated.providersConfig[0].providerOptions).toEqual({ reasoningEffort: "none" })
    })
  })

  it("leaves providers on models that are still listed untouched", () => {
    const kept = [
      provider("togetherai", "Qwen/Qwen3.5-9B"),
      provider("togetherai", "deepseek-ai/DeepSeek-V4.1-Flash-1017"),
      provider("openrouter", "google/gemma-4-31b-it:free"),
      provider("openrouter", "deepseek/deepseek-v4.1-flash"),
      // An inactive stale customModel is not a request target.
      provider("openrouter", "openai/gpt-5.6-luna", false, "x-ai/grok-4-fast:free"),
    ]
    const moved = provider("togetherai", "Qwen/Qwen3.7-Max")

    const migrated = migrate({ providersConfig: [...kept, moved] })

    expect(
      migrated.providersConfig
        .slice(0, kept.length)
        .every((p: unknown, i: number) => p === kept[i]),
    ).toBe(true)
    expect(migrated.providersConfig[kept.length].model.model).toBe("Qwen/Qwen3.5-9B")
  })

  it("only looks at the provider's own removed list", () => {
    // Alibaba and OpenRouter still serve Qwen3.7 Max under their own names, and a typed
    // x-ai/grok-4-fast is a custom model this migration does not know.
    const config = {
      providersConfig: [
        provider("alibaba", "qwen3.7-max"),
        provider("openrouter", "Qwen/Qwen3.7-Max"),
        provider("togetherai", "x-ai/grok-4-fast:free"),
        provider("openai-compatible", "Qwen/Qwen3.7-Max"),
        provider("openrouter", "google/gemma-4-31b-it:free", true, "x-ai/grok-4-fast"),
      ],
    }

    expect(migrate(config)).toBe(config)
  })

  it("returns the config by identity when nothing moves, including on a second run", () => {
    const config = { providersConfig: [provider("togetherai", "Qwen/Qwen3.5-9B")], other: { a: 1 } }
    expect(migrate(config)).toBe(config)

    const once = migrate({ providersConfig: [provider("openrouter", "x-ai/grok-4-fast:free")] })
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
        { provider: "togetherai" },
        { provider: "togetherai", model: "Qwen/Qwen3.7-Max" },
        provider("constructor", "Qwen/Qwen3.7-Max"),
        provider("togetherai", "toString"),
      ],
    }
    expect(migrate(odd)).toBe(odd)
  })
})
