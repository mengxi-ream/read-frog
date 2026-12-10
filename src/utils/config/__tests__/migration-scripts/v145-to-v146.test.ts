import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v145-to-v146"

describe("v145-to-v146 migration", () => {
  it("adds blur translation, off", () => {
    const oldConfig = {
      videoSubtitles: { enabled: true, style: { displayMode: "bilingual", customCSS: null } },
    }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      videoSubtitles: {
        enabled: true,
        style: { displayMode: "bilingual", customCSS: null, blurTranslation: false },
      },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps a choice the reader already made", () => {
    const config = { videoSubtitles: { style: { blurTranslation: true } } }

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
