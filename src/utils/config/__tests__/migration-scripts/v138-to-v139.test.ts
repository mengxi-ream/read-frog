import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v138-to-v139"

describe("v138-to-v139 migration", () => {
  it("leaves the Read Frog voice off", () => {
    const oldConfig = { tts: { defaultVoice: "en-US-GuyNeural", rate: 10 } }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      tts: { defaultVoice: "en-US-GuyNeural", rate: 10, useReadFrogVoice: false },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps a value already stored", () => {
    const config = { tts: { useReadFrogVoice: true } }
    expect(migrate(config)).toBe(config)
  })

  it("leaves a config without a tts section for the schema to fill", () => {
    const config = { floatingButton: { enabled: true } }
    expect(migrate(config)).toBe(config)
  })

  it("leaves anything but a config alone", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
  })
})
