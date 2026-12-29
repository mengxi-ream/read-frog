import { afterEach, describe, expect, it, vi } from "vitest"
import { scoreSearchItem, scoreSearchText } from "../search-match"

// Each key is its own text, and an English one is tagged as such.
const ui = vi.hoisted(() => ({ locale: "en" }))
vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => ui.locale,
  translateIn: (locale: string, key: string) => `${key}@${locale}`,
}))

// What the search shows for three settings in English and Simplified Chinese.
const SETTINGS = {
  en: {
    pageTranslationShortcut: {
      title: "Page translation",
      places: ["Shortcuts"],
      description: "Translate the whole page.",
    },
    simpleMode: {
      title: "Simple mode",
      places: ["Simple mode"],
      description:
        "A feature you turn off is as if it weren't installed: it no longer shows on web pages, and its shortcuts do nothing.",
    },
    configBackup: {
      title: "Config backup",
      places: ["Preferences", "Config"],
      description:
        "Automatic backups are created every hour if the config is changed. You can restore previous configurations here.",
    },
  },
  "zh-CN": {
    pageTranslationShortcut: {
      title: "网页翻译",
      places: ["快捷键"],
      description: "翻译整个网页。",
    },
    simpleMode: {
      title: "简洁模式",
      places: ["简洁模式"],
      description: "关掉的功能就像没装：网页上不出现，快捷键也不响应。",
    },
    configBackup: {
      title: "配置备份",
      places: ["偏好设置", "配置"],
      description: "如果配置发生变化，每小时会自动创建备份。您可以在这里恢复之前的配置。",
    },
  },
}

describe("settings search matching", () => {
  it.each([
    ["en", "shortcuts"],
    ["zh-CN", "快捷键"],
  ] as const)("finds the shortcuts by the page they are on, in %s", (locale, query) => {
    const { pageTranslationShortcut, simpleMode, configBackup } = SETTINGS[locale]

    const shortcut = scoreSearchText(pageTranslationShortcut, query)
    expect(shortcut).toBeGreaterThan(scoreSearchText(simpleMode, query))
    expect(scoreSearchText(simpleMode, query)).toBeGreaterThan(0)
    // Its description holds s, h, o, r, t, c, u, t, s in that order, but not the word.
    expect(scoreSearchText(configBackup, query)).toBe(0)
  })

  it("puts the title that is the query, then one that starts with it, then one that holds it", () => {
    const score = (title: string) => scoreSearchText({ title, places: [] }, "queue")

    expect(score("Queue")).toBeGreaterThan(score("Queue size"))
    expect(score("Queue size")).toBeGreaterThan(score("Translation queue"))
    expect(score("Translation queue")).toBeGreaterThan(0)
  })

  it("finds a title before the page or section, and those before a description", () => {
    const inTitle = scoreSearchText({ title: "Clear cache", places: [] }, "cache")
    const inPlace = scoreSearchText({ title: "Request rate", places: ["Cache"] }, "cache")
    const inDescription = scoreSearchText(
      { title: "Request rate", places: [], description: "Kept in the cache" },
      "cache",
    )

    expect(inTitle).toBeGreaterThan(inPlace)
    expect(inPlace).toBeGreaterThan(inDescription)
    expect(inDescription).toBeGreaterThan(0)
  })

  it("finds a setting whose words are spread over its title and its page", () => {
    const { pageTranslationShortcut } = SETTINGS.en

    expect(scoreSearchText(pageTranslationShortcut, "page translation shortcuts")).toBeGreaterThan(
      0,
    )
    expect(scoreSearchText(pageTranslationShortcut, "page subtitles")).toBe(0)
  })

  it("ignores case, spaces, punctuation and full-width letters", () => {
    const { pageTranslationShortcut } = SETTINGS.en
    const score = scoreSearchText(pageTranslationShortcut, "page translation")

    expect(scoreSearchText(pageTranslationShortcut, "  PAGE   Translation ")).toBe(score)
    expect(scoreSearchText(pageTranslationShortcut, "ｐａｇｅ ｔｒａｎｓｌａｔｉｏｎ")).toBe(score)
    expect(scoreSearchText(pageTranslationShortcut, "page-translation")).toBe(score)
    expect(scoreSearchText({ title: "AI 指令", places: [] }, "AI指令")).toBe(
      scoreSearchText({ title: "AI 指令", places: [] }, "AI 指令"),
    )
  })
})

describe("settings search items", () => {
  const item = {
    sectionId: "page-translation-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.pageTranslation.title",
    descriptionKey: "options.shortcuts.pageTranslation.description",
    pageKey: "options.shortcuts.title",
  }

  afterEach(() => {
    ui.locale = "en"
  })

  it("finds an item by its title, page or description", () => {
    for (const query of [
      "pageTranslation.title",
      "shortcuts.title",
      "pageTranslation.description",
    ]) {
      expect(scoreSearchItem(item, query)).toBeGreaterThan(0)
    }
    expect(scoreSearchItem(item, "videoSubtitles")).toBe(0)
  })

  it("finds an item by its English words in another interface language", () => {
    expect(scoreSearchItem(item, "shortcuts.title@en")).toBe(0)

    ui.locale = "zh-CN"

    expect(scoreSearchItem(item, "shortcuts.title@en")).toBeGreaterThan(0)
  })
})
