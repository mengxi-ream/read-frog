import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v166-to-v167"

describe("v166-to-v167 migration", () => {
  it.each([true, false])("adds short sentences and keeps AI segmentation %s", (aiSegmentation) => {
    const oldConfig = { videoSubtitles: { enabled: true, aiSegmentation } }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({
      videoSubtitles: { enabled: true, aiSegmentation, sentenceCut: "short" },
    })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps a choice the reader already made", () => {
    const config = { videoSubtitles: { sentenceCut: "whole" } }

    expect(migrate(config)).toBe(config)
  })

  it("leaves malformed config shapes unchanged", () => {
    expect(migrate(null)).toBeNull()
    expect(migrate([])).toEqual([])
    expect(migrate({})).toEqual({})
    expect(migrate({ videoSubtitles: null })).toEqual({ videoSubtitles: null })
    expect(migrate({ videoSubtitles: [] })).toEqual({ videoSubtitles: [] })
  })
})
