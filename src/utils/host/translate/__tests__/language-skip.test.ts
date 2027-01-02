// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { flushBatchedOperations } from "@/utils/host/dom/batch-dom"
import { translateNodes } from "../core/translation-modes"
import { getLanguageSkipReason } from "../language-skip"

const mocks = vi.hoisted(() => ({
  translateTextForPage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/host/translate/translate-variants", () => ({
  translateTextForPage: mocks.translateTextForPage,
}))

type PageSettings = Partial<Config["pageTranslation"]["page"]>

const CHINESE = "咖啡树原产于非洲，现在在许多热带国家种植，这里的人们每天都会喝。"
const ENGLISH = "It has a stimulating effect on people, mostly because of the caffeine in it."

function createConfig(
  page: PageSettings = {},
  mode: Config["pageTranslation"]["mode"] = "bilingual",
): Config {
  const config = structuredClone(DEFAULT_CONFIG)
  config.pageTranslation.mode = mode
  Object.assign(config.pageTranslation.page, {
    enableTargetLanguageSkip: true,
    skipLanguages: [],
    minCharactersPerNode: 0,
    minWordsPerNode: 0,
    ...page,
  })
  config.language.targetCode = "zh-Hans"
  return config
}

beforeEach(() => {
  document.body.replaceChildren()
  mocks.translateTextForPage.mockReset().mockResolvedValue(undefined)
})

afterEach(() => flushBatchedOperations())

describe("getLanguageSkipReason", () => {
  it.each<[string, string, PageSettings, string | null]>([
    ["the target language", CHINESE, {}, "targetLanguage"],
    ["a short label in the target language", "设置", {}, "targetLanguage"],
    ["a language of the list", ENGLISH, { skipLanguages: ["en"] }, "skipLanguage"],
    [
      "the target language, where only the list asks",
      CHINESE,
      { enableTargetLanguageSkip: false, skipLanguages: ["zh-Hans"] },
      "skipLanguage",
    ],
    ["another language", ENGLISH, {}, null],
    ["the target language, with both off", CHINESE, { enableTargetLanguageSkip: false }, null],
  ])("for text in %s", async (_, text, page, reason) => {
    expect(await getLanguageSkipReason(text, createConfig(page))).toBe(reason)
  })
})

describe.each(["bilingual", "translationOnly"] as const)("%s translation", (mode) => {
  const translate = async (text: string, page?: PageSettings) => {
    const source = document.createElement("div")
    source.textContent = text
    document.body.append(source)
    await translateNodes([source.firstChild!], "walk-id", false, createConfig(page, mode))
    flushBatchedOperations()
  }

  it.each<[string, string, PageSettings]>([
    ["in the target language", CHINESE, {}],
    ["in a language of the list", ENGLISH, { skipLanguages: ["en"] }],
  ])("puts nothing on the page for a paragraph %s", async (_, text, page) => {
    await translate(text, page)
    expect(mocks.translateTextForPage).not.toHaveBeenCalled()
    expect(document.querySelectorAll(".read-frog-translated-content-wrapper")).toHaveLength(0)
  })

  it("translates a paragraph in another language", async () => {
    await translate(ENGLISH)
    expect(mocks.translateTextForPage).toHaveBeenCalledOnce()
  })
})
