import type { LanguageTag } from "@read-frog/definitions"
import type { Config } from "@/types/config/config"
import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { shouldEnableAutoTranslation } from "../auto-translation"

function createConfig(
  pageOverrides: Partial<Config["pageTranslation"]["page"]> = {},
  languageOverrides: Partial<Config["language"]> = {},
): Config {
  return {
    ...DEFAULT_CONFIG,
    language: {
      ...DEFAULT_CONFIG.language,
      ...languageOverrides,
    },
    pageTranslation: {
      ...DEFAULT_CONFIG.pageTranslation,
      page: {
        ...DEFAULT_CONFIG.pageTranslation.page,
        autoTranslatePatterns: [],
        neverAutoTranslatePatterns: [],
        autoTranslateLanguages: [],
        ...pageOverrides,
      },
    },
  }
}

describe("shouldEnableAutoTranslation", () => {
  it("returns false when a never-auto-translate pattern matches even if the auto-translate pattern matches", () => {
    const config = createConfig({
      autoTranslatePatterns: ["example.com"],
      neverAutoTranslatePatterns: ["example.com"],
    })

    expect(shouldEnableAutoTranslation("https://example.com/story", ["es"], config)).toBe(false)
  })

  it("returns false when a never-auto-translate pattern matches even if the detected language matches", () => {
    const config = createConfig({
      neverAutoTranslatePatterns: ["example.com"],
      autoTranslateLanguages: ["es"],
    })

    expect(shouldEnableAutoTranslation("https://example.com/story", ["es"], config)).toBe(false)
  })

  it("returns true when an auto-translate pattern matches and no never-auto-translate pattern matches", () => {
    // The stored shape a site typed on the options page produces: this host and
    // anything under it.
    const config = createConfig({
      autoTranslatePatterns: ["*.example.com"],
      neverAutoTranslatePatterns: ["*.blocked.example"],
    })

    expect(shouldEnableAutoTranslation("https://news.example.com/story", ["es"], config)).toBe(true)
  })

  it.each(["auto", "es"] as const)(
    "goes by the page's language with the source language at %s",
    (sourceCode) => {
      const config = createConfig({ autoTranslateLanguages: ["en"] }, { sourceCode })

      expect(shouldEnableAutoTranslation("https://example.com/story", ["en"], config)).toBe(true)
    },
  )

  it("tells apart the entries of one language when the page names its own", () => {
    const config = createConfig({ autoTranslateLanguages: ["zh-Hans", "pt-PT"] })
    const isEnabledFor = (pageLanguages: LanguageTag[]) =>
      shouldEnableAutoTranslation("https://example.com/story", pageLanguages, config)

    expect(isEnabledFor(["zh-Hans"])).toBe(true)
    expect(isEnabledFor(["zh-Hant"])).toBe(false)
    expect(isEnabledFor(["pt-BR"])).toBe(false)
    expect(isEnabledFor(["pt-BR", "pt-PT"])).toBe(true)
  })

  it("returns false when no auto-translate rule matches", () => {
    const config = createConfig({
      autoTranslatePatterns: ["example.com"],
      autoTranslateLanguages: ["es"],
    })

    expect(shouldEnableAutoTranslation("https://other.example/story", ["en"], config)).toBe(false)
  })

  it("returns false for undetected language when no pattern matches", () => {
    const config = createConfig({
      autoTranslateLanguages: ["es"],
    })

    expect(shouldEnableAutoTranslation("https://other.example/story", [], config)).toBe(false)
  })
})
