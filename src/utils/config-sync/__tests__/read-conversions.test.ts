import type { ConvertedRecord, ReadConversion } from "../read-conversions"
import { describe, expect, it } from "vitest"
import { readRecordData } from "../read-conversions"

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
