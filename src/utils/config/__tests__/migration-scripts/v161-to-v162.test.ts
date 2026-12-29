import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v161-to-v162"

describe("v161-to-v162 migration", () => {
  it("adds the live captions settings and keeps everything else", () => {
    const config = { uiLanguage: "auto" }

    expect(migrate(config)).toEqual({
      uiLanguage: "auto",
      liveCaptions: {
        sourceLanguage: "en",
        displayMode: "bilingual",
        translateWhileSpeaking: true,
      },
    })
    // The stored config is not changed in place.
    expect(config).not.toHaveProperty("liveCaptions")
  })

  it("returns a config that has them already, or is not a config, as it is", () => {
    const saved = { liveCaptions: { sourceLanguage: "ja", displayMode: "translationOnly" } }

    expect(migrate(saved)).toBe(saved)
    expect(migrate(null)).toBeNull()
  })
})
