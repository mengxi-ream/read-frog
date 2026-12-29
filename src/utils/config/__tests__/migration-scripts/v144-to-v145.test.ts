import { describe, expect, it } from "vitest"
import { migrate } from "../../migration-scripts/v144-to-v145"

describe("v144-to-v145 migration", () => {
  it("moves a fallback voice still on an old default to today's, and no language's voice", () => {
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
    // The default before Davis.
    expect(migrate({ tts: { defaultVoice: "en-US-GuyNeural" } })).toEqual({
      tts: { defaultVoice: "en-US-AndrewMultilingualNeural" },
    })
  })

  it("returns a config with any other fallback voice, or none, as it is", () => {
    const otherVoice = { tts: { defaultVoice: "en-GB-RyanNeural" } }
    const noTts = { language: { targetCode: "en" } }
    const malformedTts = { tts: "en-US-DavisNeural" }

    expect(migrate(otherVoice)).toBe(otherVoice)
    expect(migrate(noTts)).toBe(noTts)
    expect(migrate(malformedTts)).toBe(malformedTts)
  })
})
