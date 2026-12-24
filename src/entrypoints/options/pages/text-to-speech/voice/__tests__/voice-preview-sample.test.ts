import { describe, expect, it } from "vitest"
import { getVoicePreviewSample } from "../voice-preview-sample"

describe("getVoicePreviewSample", () => {
  it.each([
    ["ja-JP-NanamiNeural", "ja"],
    ["es-MX-DaliaNeural", "es"],
    ["en-US-Harper:MAI-Voice-2", "en"],
    ["zh-CN-henan-YundengNeural", "zh-CN"],
    ["wuu-CN-XiaotongNeural", "zh-CN"],
    ["yue-CN-XiaoMinNeural", "zh-CN"],
    ["zh-HK-HiuGaaiNeural", "zh-TW"],
    ["zh-TW-YunJheNeural", "zh-TW"],
    // Every Edge voice reads English; a voice given the UI language's text may skip most of it.
    ["fr-FR-HenriNeural", "en"],
  ])("previews %s with the %s sentence", (voice, locale) => {
    expect(getVoicePreviewSample(voice)).toBe(`options.tts.voice.language.previewSample@${locale}`)
  })
})
