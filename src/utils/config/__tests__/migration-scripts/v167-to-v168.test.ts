import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v167-to-v168"

describe("v167-to-v168 migration", () => {
  it("adds an empty list and the switch, off, and leaves the web page list alone", () => {
    const oldConfig = {
      pageTranslation: { page: { skipLanguages: ["en"] } },
      videoSubtitles: { enabled: true, aiSegmentation: true },
    }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      pageTranslation: { page: { skipLanguages: ["en"] } },
      videoSubtitles: {
        enabled: true,
        aiSegmentation: true,
        skipLanguages: [],
        preferTargetLanguageTrack: false,
      },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps a choice that is already there", () => {
    const videoSubtitles = { skipLanguages: ["zh-Hans"], preferTargetLanguageTrack: true }
    const config = { videoSubtitles }
    expect(migrate(config)).toBe(config)
    expect(migrate({ videoSubtitles: { skipLanguages: ["zh-Hans"] } })).toEqual({
      videoSubtitles: { skipLanguages: ["zh-Hans"], preferTargetLanguageTrack: false },
    })
  })

  it("leaves malformed config shapes unchanged", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
    expect(migrate({})).toEqual({})
    expect(migrate({ videoSubtitles: null })).toEqual({ videoSubtitles: null })
    expect(migrate({ videoSubtitles: [] })).toEqual({ videoSubtitles: [] })
  })
})
