import type { ConvertedRecord, ReadConversion } from "../read-conversions"
import { describe, expect, it } from "vitest"
import { READ_CONVERSIONS, readRecordData } from "../read-conversions"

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

  it("shows a conversion of a record every device starts with the defaults under the cloud's values", () => {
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
