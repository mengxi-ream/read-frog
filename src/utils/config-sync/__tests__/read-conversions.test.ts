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
})
