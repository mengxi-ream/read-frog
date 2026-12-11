import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v147-to-v148"

function ifapi(
  model: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Record<string, any> {
  return {
    id: "ifapi-default",
    name: "IF API",
    enabled: true,
    provider: "ifapi",
    baseURL: "https://cn.ifapi.org/v1",
    model: { isCustomModel: false, customModel: null, ...model },
    ...extra,
  }
}

describe("v147-to-v148 migration", () => {
  it("moves the IF API preset off GPT-6 Luna, and keeps the options that turn reasoning off", () => {
    const config = {
      uiLanguage: "auto",
      providersConfig: [
        ifapi({ model: "gpt-6-luna" }, { providerOptions: { reasoning_effort: "none" } }),
      ],
    }

    expect(migrate(config)).toEqual({
      uiLanguage: "auto",
      providersConfig: [
        ifapi({ model: "claude-haiku-5-5" }, { providerOptions: { reasoning_effort: "none" } }),
      ],
    })
    // The stored config is not changed in place.
    expect(config.providersConfig[0]!.model.model).toBe("gpt-6-luna")
  })

  it("moves every IF API provider, a second one the user added too", () => {
    const config = {
      providersConfig: [
        ifapi({ model: "gpt-6-luna" }),
        ifapi({ model: "gpt-6-luna" }, { id: "ifapi-2", name: "IF API 2" }),
      ],
    }

    expect(migrate(config).providersConfig.map((p: any) => p.model.model)).toEqual([
      "claude-haiku-5-5",
      "claude-haiku-5-5",
    ])
  })

  it("keeps the options apply recommended saved for GPT-6 Luna, and any others, as they are", () => {
    const recommended = ifapi(
      { model: "gpt-6-luna" },
      { providerOptions: { reasoningEffort: "medium" } },
    )
    const own = ifapi(
      { model: "gpt-6-luna" },
      { id: "ifapi-2", providerOptions: { reasoningEffort: "high" } },
    )

    const [moved, kept] = migrate({ providersConfig: [recommended, own] }).providersConfig

    expect(moved).toEqual(
      ifapi({ model: "claude-haiku-5-5" }, { providerOptions: { reasoningEffort: "medium" } }),
    )
    expect(kept.providerOptions).toEqual({ reasoningEffort: "high" })
    expect(kept.model.model).toBe("claude-haiku-5-5")
  })

  it("puts a typed GPT-6 Luna back on the list as Claude Haiku 5.5", () => {
    const config = {
      providersConfig: [
        ifapi(
          { model: "deepseek-v4.1-flash", isCustomModel: true, customModel: " GPT-6-Luna " },
          { providerOptions: { reasoningEffort: "medium" } },
        ),
      ],
    }

    expect(migrate(config).providersConfig).toEqual([
      ifapi(
        { model: "claude-haiku-5-5", isCustomModel: false, customModel: null },
        { providerOptions: { reasoningEffort: "medium" } },
      ),
    ])
  })

  it("keeps a custom model the user typed, and the options that go with it", () => {
    const config = {
      providersConfig: [
        ifapi(
          { model: "gpt-6-luna", isCustomModel: true, customModel: "my-model" },
          { providerOptions: { reasoningEffort: "medium" } },
        ),
      ],
    }

    expect(migrate(config).providersConfig).toEqual([
      ifapi(
        { model: "claude-haiku-5-5", isCustomModel: true, customModel: "my-model" },
        { providerOptions: { reasoningEffort: "medium" } },
      ),
    ])
  })

  it("leaves GPT-6 Luna where it is still served, and returns a config with nothing to move as it is", () => {
    const config = {
      providersConfig: [
        {
          id: "openai-default",
          provider: "openai",
          model: { model: "gpt-6-luna", isCustomModel: false, customModel: null },
        },
        {
          id: "azure-default",
          provider: "azure",
          model: { model: "gpt-6-luna", isCustomModel: false, customModel: null },
        },
        ifapi({ model: "gpt-6.1-terra" }),
      ],
    }

    expect(migrate(config)).toBe(config)
    const migrated = migrate({ providersConfig: [ifapi({ model: "gpt-6-luna" })] })
    expect(migrate(migrated)).toBe(migrated)
    expect(migrate(null)).toBeNull()
    expect(migrate({ uiLanguage: "auto" })).toEqual({ uiLanguage: "auto" })
  })
})
