import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v167-to-v168"

describe("v167-to-v168 migration", () => {
  it.each([
    [true, "short"],
    [false, "off"],
  ])("turns a switch that was %s into %s", (before, after) => {
    const oldConfig = { videoSubtitles: { enabled: true, aiSegmentation: before } }
    const snapshot = structuredClone(oldConfig)

    const migrated = migrate(oldConfig)

    expect(migrated).toEqual({ videoSubtitles: { enabled: true, aiSegmentation: after } })
    expect(oldConfig).toEqual(snapshot)
    expect(migrate(migrated)).toBe(migrated)
  })

  it("keeps a choice a newer page stored ahead of the migration", () => {
    const config = { videoSubtitles: { aiSegmentation: "whole" } }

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
