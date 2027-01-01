import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v162-to-v163"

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

function withOptions(base: ReturnType<typeof provider>, providerOptions: unknown) {
  return { ...base, providerOptions }
}

const MOVES: Array<
  [provider: string, removed: string, replacement: string, recommended: Record<string, unknown>]
> = [
  ["anthropic", "claude-opus-4-5", "claude-opus-5-5", { thinking: { type: "disabled" } }],
  ["alibaba", "qwen3.5-plus", "qwen3.7-plus", { enableThinking: false }],
]

describe("v162-to-v163 migration", () => {
  it.each(MOVES)("moves %s off %s onto %s", (type, removed, replacement) => {
    const oldConfig = { providersConfig: [provider(type, removed)] }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated.providersConfig).toEqual([provider(type, replacement)])
    expect(oldConfig).toEqual(snapshot)
  })

  // Ticking "enter custom model" copies the selected id into customModel, and requests
  // go to customModel, so a removed id parked there must not survive the migration.
  it.each(MOVES)(
    "moves %s off a custom model naming %s, however it was typed, back onto %s",
    (type, removed, replacement) => {
      for (const typed of [removed, `  ${removed.toUpperCase()} `]) {
        const migrated = migrate({ providersConfig: [provider(type, removed, true, typed)] })

        expect(migrated.providersConfig[0].model).toEqual({
          model: replacement,
          isCustomModel: false,
          customModel: null,
        })
      }
    },
  )

  it("rewrites the listed model but keeps a custom model the user typed", () => {
    const migrated = migrate({
      providersConfig: [provider("anthropic", "claude-opus-4-5", true, "my-claude-endpoint")],
    })

    expect(migrated.providersConfig[0].model).toEqual({
      model: "claude-opus-5-5",
      isCustomModel: true,
      customModel: "my-claude-endpoint",
    })
  })

  describe("saved provider options", () => {
    it.each(MOVES)(
      "drops the recommendation saved on %s for %s, on the list or typed",
      (type, removed, replacement, recommended) => {
        const migrated = migrate({
          providersConfig: [
            withOptions(provider(type, removed), recommended),
            withOptions(provider(type, replacement, true, removed), recommended),
          ],
        })

        expect(migrated.providersConfig).toEqual([
          provider(type, replacement),
          provider(type, replacement),
        ])
      },
    )

    it.each(MOVES)("keeps options the user changed on %s for %s", (type, removed, replacement) => {
      for (const options of [{}, { effort: "high" }]) {
        const migrated = migrate({
          providersConfig: [withOptions(provider(type, removed), options)],
        })

        expect(migrated.providersConfig).toEqual([
          withOptions(provider(type, replacement), options),
        ])
      }
    })

    // With a custom model the user typed, requests went to that model, not the removed one,
    // so its options are the user's even when they happen to match.
    it("keeps options when the request target is a custom model the user typed", () => {
      const options = { thinking: { type: "disabled" } }
      const migrated = migrate({
        providersConfig: [
          withOptions(
            provider("anthropic", "claude-opus-4-5", true, "my-claude-endpoint"),
            options,
          ),
        ],
      })

      expect(migrated.providersConfig[0].model.model).toBe("claude-opus-5-5")
      expect(migrated.providersConfig[0].providerOptions).toEqual(options)
    })
  })

  it("leaves the same models on hosts with dates of their own, and everything else", () => {
    const config = {
      providersConfig: [
        provider("bedrock", "us.anthropic.claude-opus-4-5-20251101-v1:0"),
        provider("atlascloud", "qwen/qwen3.5-plus"),
        provider("openai-compatible", "use-custom-model", true, "claude-opus-4-5"),
        provider("anthropic", "claude-opus-4-6"),
        provider("alibaba", "qwen3.5-flash"),
        // An inactive stale customModel is not a request target.
        provider("anthropic", "claude-haiku-5-5", false, "claude-opus-4-5"),
        // A snapshot id was never on the list, so it is one the user typed.
        provider("anthropic", "claude-haiku-5-5", true, "claude-opus-4-5-20251101"),
      ],
    }

    expect(migrate(config)).toBe(config)
  })

  it("returns the config by identity on a second run", () => {
    const once = migrate({ providersConfig: [provider("alibaba", "qwen3.5-plus")] })
    expect(migrate(once)).toBe(once)
  })

  it("leaves malformed shapes for the schema parse", () => {
    expect(migrate(null)).toBeNull()

    const noProviders = { language: {} }
    expect(migrate(noProviders)).toBe(noProviders)

    const odd = {
      providersConfig: [
        null,
        { provider: "anthropic" },
        { provider: "anthropic", model: "claude-opus-4-5" },
        provider("constructor", "claude-opus-4-5"),
        provider("anthropic", "toString"),
      ],
    }
    expect(migrate(odd)).toBe(odd)
  })
})
