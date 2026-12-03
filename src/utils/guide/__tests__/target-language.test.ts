import { describe, expect, it } from "vitest"
import { getGuideTargetLanguageAnswer, resolveGuideTargetLanguage } from "../target-language"

describe("resolveGuideTargetLanguage", () => {
  it("takes the language tag the guide page sends", () => {
    expect(resolveGuideTargetLanguage({ languageTag: "pt-PT" })).toBe("pt-PT")
    expect(resolveGuideTargetLanguage({ languageTag: "zh-Hant" })).toBe("zh-Hant")
  })

  it("no longer reads the ISO 639-3 code guide pages from before tags sent", () => {
    expect(resolveGuideTargetLanguage({ langCodeISO6393: "cmn" })).toBeNull()
    expect(resolveGuideTargetLanguage({ languageTag: "pt", langCodeISO6393: "por" })).toBeNull()
  })

  it("returns null when the tag is missing", () => {
    expect(resolveGuideTargetLanguage({})).toBeNull()
    expect(resolveGuideTargetLanguage({ languageTag: undefined })).toBeNull()
    expect(resolveGuideTargetLanguage({ languageTag: null })).toBeNull()
  })

  it("returns null for unlisted tags and non-object payloads", () => {
    expect(resolveGuideTargetLanguage({ languageTag: "zz" })).toBeNull()
    expect(resolveGuideTargetLanguage({ languageTag: "eng" })).toBeNull()
    expect(resolveGuideTargetLanguage({ languageTag: "english" })).toBeNull()
    expect(resolveGuideTargetLanguage({ languageTag: 42 })).toBeNull()
    expect(resolveGuideTargetLanguage(null)).toBeNull()
    expect(resolveGuideTargetLanguage(undefined)).toBeNull()
    expect(resolveGuideTargetLanguage("en")).toBeNull()
  })
})

describe("getGuideTargetLanguageAnswer", () => {
  it("answers with the tag", () => {
    expect(getGuideTargetLanguageAnswer("pt-PT")).toEqual({
      targetLanguage: "pt-PT",
      languageTag: "pt-PT",
    })
  })
})
