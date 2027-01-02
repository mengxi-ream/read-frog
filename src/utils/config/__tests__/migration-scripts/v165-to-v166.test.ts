import { describe, expect, it } from "vitest"
import { configSchema } from "@/types/config/config"
import { migrateConfig } from "../../migration"
import { migrate } from "../../migration-scripts/v165-to-v166"
import { testSeries as v150TestSeries } from "../example/v150"
import { testSeries as v163TestSeries } from "../example/v163"
import { testSeries as v165TestSeries } from "../example/v165"

const LISTED = "deepseek-v3.1"

function tensdaq(overrides: Record<string, unknown> = {}) {
  return {
    id: "tensdaq-default",
    name: "Tensdaq",
    description: "My own note",
    enabled: false,
    provider: "tensdaq",
    apiKey: "sk-tensdaq",
    baseURL: "https://proxy.example/v1",
    headers: { "x-team": "reading" },
    temperature: 0.3,
    providerOptions: { enable_thinking: false },
    model: { model: LISTED, isCustomModel: false, customModel: null },
    ...overrides,
  }
}

function migrated(provider: Record<string, unknown>) {
  return migrate({ providersConfig: [provider] }).providersConfig[0]
}

describe("v165-to-v166 migration", () => {
  it("makes a Tensdaq provider a Custom Chat Complete one and keeps the rest of it", () => {
    const provider = tensdaq()
    const snapshot = structuredClone(provider)

    expect(migrated(provider)).toEqual({
      ...provider,
      provider: "openai-compatible",
      model: { model: "use-custom-model", isCustomModel: true, customModel: LISTED },
    })
    expect(provider).toEqual(snapshot)
  })

  it.each([
    {
      stored: "a listed model",
      model: { model: LISTED, isCustomModel: false, customModel: null },
      used: LISTED,
    },
    {
      stored: "a typed model",
      model: { model: LISTED, isCustomModel: true, customModel: " my-model " },
      used: "my-model",
    },
    {
      stored: "a listed model beside an older typed one",
      model: { model: LISTED, isCustomModel: false, customModel: "my-model" },
      used: LISTED,
    },
    {
      stored: "an empty typed model",
      model: { model: LISTED, isCustomModel: true, customModel: "  " },
      used: LISTED,
    },
    {
      stored: "no typed model",
      model: { model: LISTED, isCustomModel: true, customModel: null },
      used: LISTED,
    },
  ])("keeps the model in use from $stored", ({ model, used }) => {
    expect(migrated(tensdaq({ model })).model).toEqual({
      model: "use-custom-model",
      isCustomModel: true,
      customModel: used,
    })
  })

  it.each([undefined, "", " "])("puts Tensdaq's URL for a baseURL of %j", (baseURL) => {
    expect(migrated(tensdaq({ baseURL })).baseURL).toBe("https://tensdaq-api.x-aio.com/v1")
  })

  it("moves every Tensdaq provider of a stored config to one the schema takes", async () => {
    const config = structuredClone(v163TestSeries["complex-config-from-v020"]!.config)
    const others = structuredClone(config.providersConfig)
    // v164-to-v165 moves this model, but only on Alibaba's own providers.
    const removed = "qwen3.5-plus"
    const { baseURL: _baseURL, ...withoutURL } = tensdaq({
      id: "second",
      apiKey: "sk-second",
      model: { model: LISTED, isCustomModel: true, customModel: removed },
    })
    const alibaba = {
      id: "alibaba-mine",
      name: "My Alibaba",
      enabled: true,
      provider: "alibaba",
      apiKey: "sk-alibaba",
      model: { model: removed, isCustomModel: false, customModel: null },
    }
    config.providersConfig.unshift(tensdaq())
    config.providersConfig.push(withoutURL, alibaba)

    const result = await migrateConfig(config, 163)

    expect(configSchema.safeParse(result).success).toBe(true)
    expect(result.providersConfig).toEqual([
      {
        ...tensdaq(),
        provider: "openai-compatible",
        model: { model: "use-custom-model", isCustomModel: true, customModel: LISTED },
      },
      ...others,
      {
        ...withoutURL,
        provider: "openai-compatible",
        baseURL: "https://tensdaq-api.x-aio.com/v1",
        model: { model: "use-custom-model", isCustomModel: true, customModel: removed },
      },
      { ...alibaba, model: { ...alibaba.model, model: "qwen3.7-plus" } },
    ])
  })

  // Restoring a backup runs it through `migrateConfig` from the version it was kept with. That is
  // how a user gets a Tensdaq provider back that a page dropped, having read the config before the
  // migration ran: no schema takes the type any more.
  it("brings a Tensdaq provider and its key back from a backup of an older version", async () => {
    const backup = structuredClone(v150TestSeries["complex-config-from-v020"]!.config)
    backup.providersConfig.push(tensdaq())

    const restored = configSchema.parse(await migrateConfig(backup, 150))

    expect(restored.providersConfig.at(-1)).toEqual({
      ...tensdaq(),
      provider: "openai-compatible",
      model: { model: "use-custom-model", isCustomModel: true, customModel: LISTED },
    })
  })

  it("leaves a config with no Tensdaq provider as it was", () => {
    const { config } = v165TestSeries["complex-config-from-v020"]!

    expect(migrate(config)).toEqual(config)
  })
})
