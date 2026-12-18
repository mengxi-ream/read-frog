import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v153-to-v154"

describe("v153-to-v154 migration", () => {
  it("adds keeping still when the controls appear, off", () => {
    const oldConfig = {
      videoSubtitles: {
        enabled: true,
        position: { percent: 4, anchor: "bottom" },
        style: { displayMode: "bilingual", blurTranslation: true, customCSS: null },
      },
    }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      videoSubtitles: {
        enabled: true,
        position: { percent: 4, anchor: "bottom" },
        style: {
          displayMode: "bilingual",
          blurTranslation: true,
          customCSS: null,
          keepStillWhenControlsAppear: false,
        },
      },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps a choice the reader already made", () => {
    const config = { videoSubtitles: { style: { keepStillWhenControlsAppear: true } } }

    expect(migrate(config)).toBe(config)
  })

  it("leaves malformed config shapes unchanged", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
    expect(migrate({})).toEqual({})
    expect(migrate({ videoSubtitles: null })).toEqual({ videoSubtitles: null })
    expect(migrate({ videoSubtitles: [] })).toEqual({ videoSubtitles: [] })
    expect(migrate({ videoSubtitles: { style: null } })).toEqual({
      videoSubtitles: { style: null },
    })
  })
})
