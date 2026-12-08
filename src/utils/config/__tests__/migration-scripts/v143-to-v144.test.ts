import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v143-to-v144"

describe("v143-to-v144 migration", () => {
  it("moves a fallback voice still on the old default to today's, and no language's voice", () => {
    const config = {
      language: { sourceCode: "auto", targetCode: "zh-Hans" },
      tts: {
        defaultVoice: "en-US-DavisNeural",
        languageVoices: { en: "en-US-DavisNeural", ko: "ko-KR-InJoonNeural" },
        rate: 0,
      },
    }

    expect(migrate(config)).toEqual({
      language: { sourceCode: "auto", targetCode: "zh-Hans" },
      tts: {
        defaultVoice: "en-US-AndrewMultilingualNeural",
        languageVoices: { en: "en-US-DavisNeural", ko: "ko-KR-InJoonNeural" },
        rate: 0,
      },
    })
    // The stored config is not changed in place.
    expect(config.tts.defaultVoice).toBe("en-US-DavisNeural")
  })

  it("returns a config with any other fallback voice, or none, as it is", () => {
    const otherVoice = { tts: { defaultVoice: "en-US-GuyNeural" } }
    const noTts = { language: { targetCode: "en" } }
    const malformedTts = { tts: "en-US-DavisNeural" }

    expect(migrate(otherVoice)).toBe(otherVoice)
    expect(migrate(noTts)).toBe(noTts)
    expect(migrate(malformedTts)).toBe(malformedTts)
  })
})
