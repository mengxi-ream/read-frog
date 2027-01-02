import type { SyncJson } from "../format"
import type { ConvertedRecord, ReadConversion } from "../read-conversions"
import { describe, expect, it, vi } from "vitest"
import { deviceMigrationNames, READ_CONVERSIONS, readRecordData } from "../read-conversions"

describe("read conversions", () => {
  it("gives each conversion the record as the cloud has it", () => {
    const record = {
      kind: "provider",
      id: "my-openai",
      data: { provider: "openai", model: "old-model", temperature: 1 },
      fieldTimes: {
        provider: "2026-11-01T00:00:00.000Z",
        model: "2026-11-02T00:00:00.000Z",
        temperature: "2026-11-03T00:00:00.000Z",
      },
    }
    const seen: ConvertedRecord[] = []
    const conversions: ReadConversion[] = [
      {
        kind: "provider",
        field: "model",
        convert: (value, from) => {
          seen.push(from)
          return from.data.provider === "openai" && value === "old-model" ? "new-model" : value
        },
      },
      {
        kind: "provider",
        field: "temperature",
        convert: (value, from) => {
          seen.push(from)
          return value
        },
      },
    ]

    expect(readRecordData(record, conversions)).toEqual({
      provider: "openai",
      model: "new-model",
      temperature: 1,
    })
    // The second sees the cloud's model, not what the first made of it.
    const asTheCloudHasIt = { id: "my-openai", data: record.data, fieldTimes: record.fieldTimes }
    expect(seen).toEqual([asTheCloudHasIt, asTheCloudHasIt])
    expect(record.data.model).toBe("old-model")
  })

  it("shows a conversion of a default provider with the defaults under the cloud's values", () => {
    // The cloud keeps of a default provider only what differs from the
    // defaults: no type.
    const record = {
      kind: "provider",
      id: "openai-default",
      data: { model: "old-model" },
      fieldTimes: { model: "2026-11-02T00:00:00.000Z" },
      defaults: { provider: "openai", model: "default-model", temperature: 1 },
    }
    const seen: ConvertedRecord[] = []
    const conversions: ReadConversion[] = [
      {
        kind: "provider",
        field: "model",
        convert: (value, from) => {
          seen.push(from)
          return from.data.provider === "openai" && value === "old-model" ? "new-model" : value
        },
      },
    ]

    // Only what the cloud has is converted and read; the defaults are not.
    expect(readRecordData(record, conversions)).toEqual({ model: "new-model" })
    expect(seen).toEqual([
      {
        id: "openai-default",
        data: { provider: "openai", model: "old-model", temperature: 1 },
        fieldTimes: record.fieldTimes,
      },
    ])
  })
})

describe("the conversion v148 registers for IF API's GPT-6 Luna", () => {
  const luna = { model: "gpt-6-luna", isCustomModel: false, customModel: null }
  const haiku = { model: "claude-haiku-5-5", isCustomModel: false, customModel: null }
  const fieldTimes = { model: "2026-11-02T00:00:00.000Z" }

  it("reads the default IF API provider's GPT-6 Luna as Claude Haiku 5.5, by the type its defaults give", () => {
    const record = {
      kind: "provider",
      id: "ifapi-default",
      data: { model: luna },
      fieldTimes,
      defaults: { provider: "ifapi", model: haiku },
    }

    expect(readRecordData(record, READ_CONVERSIONS)).toEqual({ model: haiku })
  })

  it("reads a typed GPT-6 Luna as Claude Haiku 5.5 on the list", () => {
    const record = {
      kind: "provider",
      id: "ifapi-2",
      data: {
        provider: "ifapi",
        model: { model: "deepseek-v4.1-flash", isCustomModel: true, customModel: "GPT-6-Luna " },
      },
      fieldTimes,
    }

    expect(readRecordData(record, READ_CONVERSIONS).model).toEqual(haiku)
  })

  it("leaves GPT-6 Luna where it is still served, and IF API's other models", () => {
    const openai = {
      kind: "provider",
      id: "my-openai",
      data: { provider: "openai", model: luna },
      fieldTimes,
    }
    const terra = {
      kind: "provider",
      id: "ifapi-3",
      data: { provider: "ifapi", model: { ...luna, model: "gpt-6.1-terra" } },
      fieldTimes,
    }

    expect(readRecordData(openai, READ_CONVERSIONS)).toEqual(openai.data)
    expect(readRecordData(terra, READ_CONVERSIONS).model).toEqual(terra.data.model)
  })
})

describe("the conversion v149 registers for the models dropped from the lists", () => {
  const fieldTimes = { model: "2026-12-10T00:00:00.000Z" }
  const listed = (model: string) => ({ model, isCustomModel: false, customModel: null })

  it("reads a default provider's removed model by the type its defaults give", () => {
    const openai = {
      kind: "provider",
      id: "openai-default",
      data: { model: listed("gpt-5-mini") },
      fieldTimes,
      defaults: { provider: "openai", model: listed("gpt-6-luna") },
    }
    const google = {
      kind: "provider",
      id: "google-default",
      data: { model: listed("gemini-2.5-flash-lite-preview-06-17") },
      fieldTimes,
      defaults: { provider: "google", model: listed("gemini-3.5-flash-lite") },
    }

    expect(readRecordData(openai, READ_CONVERSIONS)).toEqual({ model: listed("gpt-6.1-terra") })
    expect(readRecordData(google, READ_CONVERSIONS)).toEqual({
      model: listed("gemini-3.5-flash-lite"),
    })
  })

  it("reads a typed removed model as its replacement on the list", () => {
    const record = {
      kind: "provider",
      id: "togetherai-1",
      data: {
        provider: "togetherai",
        model: {
          model: "Qwen/Qwen3.5-9B",
          isCustomModel: true,
          customModel: " moonshotai/kimi-k2.6",
        },
      },
      fieldTimes,
    }

    expect(readRecordData(record, READ_CONVERSIONS).model).toEqual(listed("moonshotai/Kimi-K3"))
  })

  it("replaces the listed model but keeps a custom model the user typed", () => {
    const record = {
      kind: "provider",
      id: "bedrock-1",
      data: {
        provider: "bedrock",
        model: {
          model: "us.anthropic.claude-3-haiku-20240307-v1:0",
          isCustomModel: true,
          customModel: "my-inference-profile",
        },
      },
      fieldTimes,
    }

    expect(readRecordData(record, READ_CONVERSIONS).model).toEqual({
      model: "us.anthropic.claude-haiku-5-5",
      isCustomModel: true,
      customModel: "my-inference-profile",
    })
  })

  it("leaves the same ids on providers that still serve them, and models still listed", () => {
    const kept = [
      { provider: "groq", model: listed("openai/gpt-oss-120b") },
      { provider: "deepinfra", model: listed("moonshotai/Kimi-K2.6") },
      { provider: "openai-compatible", model: listed("gpt-5") },
      { provider: "google", model: listed("gemini-2.5-flash-lite") },
      { provider: "alibaba", model: listed("kimi-k2.6") },
      { provider: "openai", model: { ...listed("gpt-6-luna"), customModel: "gpt-5" } },
    ]

    for (const [index, data] of kept.entries()) {
      const record = { kind: "provider", id: `kept-${index}`, data, fieldTimes }
      expect(readRecordData(record, READ_CONVERSIONS)).toEqual(data)
    }
  })
})

describe("the conversion v153 registers for a Built-in AI model's reasoning level", () => {
  const record = (reasoning: string | Record<string, string>) => ({
    kind: "builtin_ai_model",
    id: "gpt-6.2-sol",
    data: { reasoning },
    fieldTimes: { reasoning: "2026-12-16T00:00:00.000Z" },
  })

  it("reads the one level an older build picked for the model as that level for every use", () => {
    expect(readRecordData(record("high"), READ_CONVERSIONS).reasoning).toEqual({
      pageTranslation: "high",
      videoSubtitles: "high",
      selectionTranslation: "high",
      inputTranslation: "high",
      noteSuggestion: "high",
      chat: "high",
      "default-dictionary": "high",
      "default-sentence-analysis": "high",
      "default-improve-writing": "high",
    })
  })

  it("leaves levels already picked per use as they are", () => {
    const perUse = { chat: "medium", "action-1": "low" }

    expect(readRecordData(record(perUse), READ_CONVERSIONS).reasoning).toEqual(perUse)
  })
})

describe("the conversion v155 registers for the click on the frog", () => {
  const record = (id: string, value: string, fieldTimes: Record<string, string> = {}) => ({
    kind: "setting",
    id,
    data: { value },
    fieldTimes,
  })

  it('reads the cloud\'s "panel" as it is, with a time or without', () => {
    const click = record("floatingButton.clickAction", "panel", {
      value: "2026-01-01T00:00:00.000Z",
    })

    expect(readRecordData(click, READ_CONVERSIONS)).toEqual({ value: "panel" })
    expect(readRecordData(record("floatingButton.clickAction", "panel"), READ_CONVERSIONS)).toEqual(
      { value: "panel" },
    )
  })

  it("tells what the migration made of it, for that setting only, while not counted yet", () => {
    const firstCount = { asMigrated: true, deviceMigrations: new Set(["v155-frog-click"]) }
    const click = (value: string) => record("floatingButton.clickAction", value)

    expect(readRecordData(click("panel"), READ_CONVERSIONS, firstCount)).toEqual({
      value: "translate",
    })
    expect(readRecordData(click("translate"), READ_CONVERSIONS, firstCount)).toEqual({
      value: "translate",
    })
    expect(
      readRecordData(record("some.other.setting", "panel"), READ_CONVERSIONS, firstCount),
    ).toEqual({ value: "panel" })
    // Once counted, a "translate" that differs is the user's.
    expect(readRecordData(click("panel"), READ_CONVERSIONS, { asMigrated: true })).toEqual({
      value: "panel",
    })
  })
})

describe("the conversion v168 registers for the click on a phone's frog", () => {
  const click = {
    kind: "setting",
    id: "floatingButton.clickAction",
    data: { value: "panel" },
    fieldTimes: {},
  }
  const firstCount = { asMigrated: true, deviceMigrations: new Set(["v168-phone-frog-click"]) }

  it("tells what the migration made of the value only on a phone, which is where it ran", () => {
    expect(readRecordData(click, READ_CONVERSIONS, firstCount)).toEqual({ value: "panel" })

    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Android 16; Mobile; rv:162.0)" })
    try {
      expect(readRecordData(click, READ_CONVERSIONS, firstCount)).toEqual({ value: "translate" })
      expect(readRecordData(click, READ_CONVERSIONS)).toEqual({ value: "panel" })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe("the conversion v158 registers for the models dropped from the lists", () => {
  const fieldTimes = { model: "2026-12-17T00:00:00.000Z" }
  const listed = (model: string) => ({ model, isCustomModel: false, customModel: null })

  it("reads a default provider's removed model by the type its defaults give", () => {
    const openrouter = {
      kind: "provider",
      id: "openrouter-default",
      data: { model: listed("x-ai/grok-4-fast:free") },
      fieldTimes,
      defaults: { provider: "openrouter", model: listed("google/gemma-4-31b-it:free") },
    }

    expect(readRecordData(openrouter, READ_CONVERSIONS)).toEqual({
      model: listed("google/gemma-4-31b-it:free"),
    })
  })

  it("reads a typed removed model as its replacement on the list", () => {
    const record = {
      kind: "provider",
      id: "togetherai-1",
      data: {
        provider: "togetherai",
        model: { model: "Qwen/Qwen3.5-9B", isCustomModel: true, customModel: "qwen/qwen3.7-max " },
      },
      fieldTimes,
    }

    expect(readRecordData(record, READ_CONVERSIONS).model).toEqual(listed("Qwen/Qwen3.5-9B"))
  })

  // v149 moves Together's Qwen3.5 397B onto Qwen3.7 Max, which v158 moves in turn.
  it("reads a model v149 moved onto Qwen3.7 Max through both conversions", () => {
    const record = {
      kind: "provider",
      id: "togetherai-2",
      data: { provider: "togetherai", model: listed("Qwen/Qwen3.5-397B-A17B") },
      fieldTimes: { model: "2026-11-01T00:00:00.000Z" },
    }

    expect(readRecordData(record, READ_CONVERSIONS).model).toEqual(listed("Qwen/Qwen3.5-9B"))
  })

  it("leaves the same ids on providers that still serve them, and models still listed", () => {
    const kept = [
      { provider: "alibaba", model: listed("qwen3.7-max") },
      { provider: "openai-compatible", model: listed("Qwen/Qwen3.7-Max") },
      { provider: "togetherai", model: listed("deepseek-ai/DeepSeek-V4.1-Flash-1214") },
      { provider: "openrouter", model: listed("deepseek/deepseek-v4.1-flash") },
      {
        provider: "openrouter",
        model: { ...listed("openai/gpt-5.6-luna"), customModel: "x-ai/grok-4-fast:free" },
      },
    ]

    for (const [index, data] of kept.entries()) {
      const record = { kind: "provider", id: `kept-${index}`, data, fieldTimes }
      expect(readRecordData(record, READ_CONVERSIONS)).toEqual(data)
    }
  })
})

describe("the conversion v160 registers for the models dropped from the lists", () => {
  const fieldTimes = { model: "2026-12-24T00:00:00.000Z" }
  const listed = (model: string) => ({ model, isCustomModel: false, customModel: null })

  it("reads a default provider's removed model by the type its defaults give", () => {
    const openai = {
      kind: "provider",
      id: "openai-default",
      data: { model: listed("gpt-4o-mini") },
      fieldTimes,
      defaults: { provider: "openai", model: listed("gpt-6-luna") },
    }

    expect(readRecordData(openai, READ_CONVERSIONS)).toEqual({ model: listed("gpt-6-luna") })
  })

  it("reads a typed removed model as its replacement on the list", () => {
    const record = {
      kind: "provider",
      id: "bedrock-1",
      data: {
        provider: "bedrock",
        model: {
          model: "us.amazon.nova-micro-v1:0",
          isCustomModel: true,
          customModel: "us.anthropic.claude-opus-4-1-20250805-v1:0 ",
        },
      },
      fieldTimes,
    }

    expect(readRecordData(record, READ_CONVERSIONS).model).toEqual(
      listed("us.anthropic.claude-opus-4-8"),
    )
  })

  it("leaves the same ids on providers that still serve them, and models still listed", () => {
    const kept = [
      { provider: "azure", model: listed("gpt-4o") },
      { provider: "deepinfra", model: listed("deepseek-ai/DeepSeek-R1") },
      {
        provider: "openai-compatible",
        model: { model: "use-custom-model", isCustomModel: true, customModel: "gpt-4.1" },
      },
      { provider: "openai", model: listed("gpt-5.1") },
      { provider: "openai", model: { ...listed("gpt-6-luna"), customModel: "gpt-4o" } },
    ]

    for (const [index, data] of kept.entries()) {
      const record = { kind: "provider", id: `kept-${index}`, data, fieldTimes }
      expect(readRecordData(record, READ_CONVERSIONS)).toEqual(data)
    }
  })
})

describe("the conversions v161 registers for Built-in AI's Claude Sonnet 5.5", () => {
  const OLD = "read-frog-ai:claude-sonnet-5-5"
  const NEW = "read-frog-ai:claude-sonnet-5-6"
  // Written long after the migration, by a build from before it.
  const later = "2027-06-01T00:00:00.000Z"

  function readSetting(id: string, value: SyncJson) {
    const record = { kind: "setting", id, data: { value }, fieldTimes: { value: later } }
    return readRecordData(record, READ_CONVERSIONS).value
  }

  it("reads it as Claude Sonnet 5.6 in a setting and an action, whenever it was written", () => {
    expect(readSetting("chat.providerId", OLD)).toBe(NEW)
    for (const kind of ["ai_action", "builtin_action"]) {
      const record = {
        kind,
        id: "default-dictionary",
        data: { enabled: false, providerId: OLD },
        fieldTimes: { providerId: later },
      }
      expect(readRecordData(record, READ_CONVERSIONS)).toEqual({ enabled: false, providerId: NEW })
    }
  })

  it("reads the hub's list as the migration leaves it", () => {
    const hub = "translationHub.selectedProviderIds"

    expect(readSetting(hub, ["a", OLD, "b", NEW])).toEqual(["a", NEW, "b"])
    expect(readSetting(hub, null)).toBeNull()
  })

  it("leaves other models, and the same model on the user's own provider", () => {
    expect(readSetting("chat.providerId", "read-frog-ai:claude-haiku-5-5")).toBe(
      "read-frog-ai:claude-haiku-5-5",
    )
    const model = { model: "claude-sonnet-5-5", isCustomModel: false, customModel: null }
    const record = {
      kind: "provider",
      id: "anthropic-mine",
      data: { provider: "anthropic", model },
      fieldTimes: { model: later },
    }
    expect(readRecordData(record, READ_CONVERSIONS).model).toEqual(model)
  })
})

describe("the conversion v165 registers for the models dropped from the lists", () => {
  const listed = (model: string) => ({ model, isCustomModel: false, customModel: null })

  // An extension from before the migration can write the old model at any time, also after the
  // migration's release.
  it.each(["2026-12-24T00:00:00.000Z", "2027-02-01T00:00:00.000Z"])(
    "reads a removed model as its replacement, listed or typed, written on %s",
    (changedAt) => {
      const typed = {
        model: "claude-haiku-5-5",
        isCustomModel: true,
        customModel: "Claude-Opus-4-5 ",
      }

      for (const model of [listed("claude-opus-4-5"), typed]) {
        const record = {
          kind: "provider",
          id: "anthropic-default",
          data: { model },
          fieldTimes: { model: changedAt },
          defaults: { provider: "anthropic", model: listed("claude-haiku-5-5") },
        }

        expect(readRecordData(record, READ_CONVERSIONS)).toEqual({
          model: listed("claude-opus-5-5"),
        })
      }
    },
  )

  it("leaves the same models on hosts that still serve them", () => {
    const kept = [
      { provider: "atlascloud", model: listed("qwen/qwen3.5-plus") },
      { provider: "bedrock", model: listed("us.anthropic.claude-opus-4-5-20251101-v1:0") },
      {
        provider: "openai-compatible",
        model: { model: "use-custom-model", isCustomModel: true, customModel: "claude-opus-4-5" },
      },
    ]

    for (const [index, data] of kept.entries()) {
      const fieldTimes = { model: "2026-12-24T00:00:00.000Z" }
      const record = { kind: "provider", id: `kept-${index}`, data, fieldTimes }
      expect(readRecordData(record, READ_CONVERSIONS)).toEqual(data)
    }
  })
})

describe("the conversions v166 registers for Tensdaq providers", () => {
  // Written long after the migration, by a build from before it.
  const later = "2027-06-01T00:00:00.000Z"
  const custom = (customModel: string | null) => ({
    model: "use-custom-model",
    isCustomModel: true,
    customModel,
  })

  function read(data: Record<string, SyncJson>) {
    const fieldTimes = Object.fromEntries(Object.keys(data).map((field) => [field, later]))
    return readRecordData({ kind: "provider", id: "mine", data, fieldTimes }, READ_CONVERSIONS)
  }

  it("reads one as a Custom Chat Complete provider, whenever it was written", () => {
    const record = {
      name: "Tensdaq",
      provider: "tensdaq",
      baseURL: "",
      temperature: 0.3,
      model: { model: "deepseek-v3.1", isCustomModel: false, customModel: "typed-before" },
    }

    expect(read(record)).toEqual({
      name: "Tensdaq",
      provider: "openai-compatible",
      baseURL: "https://tensdaq-api.x-aio.com/v1",
      temperature: 0.3,
      model: custom("deepseek-v3.1"),
    })
  })

  it("reads a model an updated device set as it is, one its user cleared too", () => {
    for (const model of [custom(" picked "), custom(""), custom(null)]) {
      expect(read({ provider: "tensdaq", model }).model).toEqual(model)
    }
  })

  // v165's conversion goes by the type and the model as well, and comes before this one.
  it("reads a model v165 removed from another provider's list as the one typed for Tensdaq", () => {
    for (const removed of ["claude-opus-4-5", "qwen3.5-plus"]) {
      const model = { model: "deepseek-v3.1", isCustomModel: true, customModel: removed }
      expect(read({ provider: "tensdaq", model }).model).toEqual(custom(removed))
      expect(read({ provider: "openai-compatible", model }).model).toEqual(custom(removed))
    }
  })

  it("leaves the same model and an empty URL on other providers", () => {
    const listed = { model: "deepseek-v3.1", isCustomModel: false, customModel: null }
    for (const data of [
      { provider: "siliconflow", baseURL: "", model: listed },
      { provider: "openai-compatible", baseURL: "", model: custom("deepseek-v3.1") },
    ]) {
      expect(read(data)).toEqual(data)
    }
  })
})

describe("device migrations", () => {
  it("have names of their own", () => {
    const names = deviceMigrationNames(READ_CONVERSIONS)
    expect(names).toContain("v155-frog-click")
    expect(new Set(names).size).toBe(names.length)
  })
})
