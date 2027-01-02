import { describe, expect, it } from "vitest"
import { parseConfig } from "@/utils/config/repair"
import { DEFAULT_CONFIG } from "@/utils/constants/config"

describe("AI segmentation in a config stored before v168", () => {
  it.each([
    [true, "short"],
    [false, "off"],
  ])("reads a switch that was %s as %s, with nothing to repair", (stored, read) => {
    const raw = {
      ...DEFAULT_CONFIG,
      videoSubtitles: { ...DEFAULT_CONFIG.videoSubtitles, aiSegmentation: stored },
    }

    const { config, repairs } = parseConfig(raw)

    expect(config.videoSubtitles.aiSegmentation).toBe(read)
    expect(repairs).toEqual([])
  })
})
