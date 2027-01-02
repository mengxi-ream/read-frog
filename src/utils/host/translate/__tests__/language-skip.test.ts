// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { flushBatchedOperations } from "@/utils/host/dom/batch-dom"
import { walkAndLabelElement } from "@/utils/host/dom/traversal"
import { translateNodes } from "../core/translation-modes"
import { getLanguageSkipReason } from "../language-skip"
import { removeOrShowNodeTranslation, translateWalkedElement } from "../node-manipulation"
import { beginPageTranslationSession, endPageTranslationSession } from "../translation-session"

const mocks = vi.hoisted(() => ({
  translateTextForPage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/host/translate/translate-variants", () => ({
  translateTextForPage: mocks.translateTextForPage,
}))

type PageSettings = Partial<Config["pageTranslation"]["page"]>

const CHINESE = "咖啡树原产于非洲，现在在许多热带国家种植，这里的人们每天都会喝。"
const ENGLISH = "It has a stimulating effect on people, mostly because of the caffeine in it."
const SPANISH = [
  "El café es una bebida que se obtiene de los granos tostados y molidos.",
  "Tiene un efecto estimulante en las personas, sobre todo por la cafeína que contiene.",
  "Las dos especies más cultivadas de esta planta crecen en países cálidos.",
]
const POSTS = [
  "Nobody told me the coffee here was this good",
  "What a lovely evening it was",
  "Can somebody help me with my homework?",
  "The bus was late again this morning",
  "Happy birthday to my little sister",
  "We finally found a house by the lake",
  "Does anyone still read the newspaper?",
  "My phone fell into the water twice",
  "They should have asked us first",
  "I am learning how to bake bread",
  "This song has been in my head all day",
  "Thank you for all the kind messages",
]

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

let pageNumber = 0

beforeEach(() => {
  // Languages are kept by address, so every test has a page of its own.
  window.history.replaceState({}, "", `/page-${(pageNumber += 1)}`)
  document.documentElement.lang = ""
  document.body.replaceChildren()
  mocks.translateTextForPage.mockReset().mockResolvedValue(undefined)
})

afterEach(() => flushBatchedOperations())

function addParagraph(text: string, parent: ParentNode = document.body) {
  const paragraph = document.createElement("p")
  paragraph.textContent = text
  parent.append(paragraph)
}

function addSpanishPage(length: number) {
  for (let added = 0, line = 0; added < length; line += 1) {
    const text = SPANISH[line % SPANISH.length]!
    addParagraph(text)
    added += text.length
  }
}

const createConfigFor = (
  targetCode: Config["language"]["targetCode"],
  mode?: Config["pageTranslation"]["mode"],
) => {
  const config = createConfig({}, mode)
  config.language.targetCode = targetCode
  return config
}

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
    addParagraph(text)
    expect(await getLanguageSkipReason(text, createConfig(page))).toBe(reason)
  })
})

describe("text that was not there when the page was read", () => {
  it("is not taken for the language of the menu, on an app that was still empty", async () => {
    const config = createConfigFor("es")
    document.documentElement.lang = "es"
    const menu = ["Configuración y privacidad", "Buscar personas", "Ver las notificaciones"]
    for (const label of menu) addParagraph(label)
    expect(await getLanguageSkipReason(menu[0]!, config)).toBe("targetLanguage")

    for (const post of POSTS) addParagraph(post)
    for (const post of POSTS) expect(await getLanguageSkipReason(post, config)).toBeNull()
  })

  it("is not taken for the language of the page before", async () => {
    const config = createConfigFor("en")
    document.documentElement.lang = "en"
    addParagraph(ENGLISH)
    expect(await getLanguageSkipReason(ENGLISH, config)).toBe("targetLanguage")

    window.history.pushState({}, "", "?video=2")
    document.body.replaceChildren()
    const comments = ["Das ist wirklich gut gemacht", "Ich freue mich schon darauf"]
    for (const comment of comments) addParagraph(comment)
    for (const comment of comments) expect(await getLanguageSkipReason(comment, config)).toBeNull()
  })

  it("goes by its own words when no read has it, as with the title", async () => {
    addSpanishPage(3_000)
    const config = createConfigFor("es")
    expect(await getLanguageSkipReason(POSTS[0]!, config)).toBeNull()
    const title = "El café, una bebida de todos los días"
    expect(await getLanguageSkipReason(title, config)).toBe("targetLanguage")
  })
})

describe("text outside the start of the page", () => {
  const attachShadow = () =>
    document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" })
  const addMenu = () => document.body.appendChild(document.createElement("nav"))

  it.each([
    ["at the end of a long page", 21_000, () => document.body],
    ["in a shadow root", 3_000, attachShadow],
    ["in the menu", 3_000, addMenu],
  ] as const)("is told by the text around it, %s", async (_, length, getParent) => {
    addSpanishPage(length)
    const parent = getParent()
    for (const post of POSTS) addParagraph(post, parent)
    for (const post of POSTS) {
      expect(await getLanguageSkipReason(post, createConfigFor("es"))).toBeNull()
    }
  })

  // Alone, franc takes them for Estonian, German and Hausa.
  it("is left alone when it is in the language of the page, however short", async () => {
    addSpanishPage(25_000)
    const headings = ["Véase también", "Geografía", "Torre Vasco da Gama"]
    for (const heading of headings) addParagraph(heading)
    for (const heading of headings) {
      expect(await getLanguageSkipReason(heading, createConfigFor("es"))).toBe("targetLanguage")
    }
  })
})

describe("a short text the person asked for", () => {
  it("goes by its own words, whatever is around it", async () => {
    addSpanishPage(3_000)
    for (const text of [POSTS[0]!, SPANISH[0]!]) addParagraph(text)
    const config = createConfigFor("es")
    expect(await getLanguageSkipReason(POSTS[0]!, config)).toBe("targetLanguage")
    expect(await getLanguageSkipReason(POSTS[0]!, config, true)).toBeNull()
    expect(await getLanguageSkipReason(SPANISH[0]!, config, true)).toBe("targetLanguage")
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

  it.each([
    ["one paragraph", "", 1],
    ["paragraphs with a blank line between them", "white-space: pre-line", 2],
  ])("translates %s when the person asks for it", async (_, style, requests) => {
    addSpanishPage(3_000)
    const source = document.createElement("div")
    source.style.cssText = style
    source.textContent = POSTS.slice(0, requests).join("\n\n")
    document.body.append(source)
    const config = createConfigFor("es", mode)

    walkAndLabelElement(source, "page-walk", config)
    await translateWalkedElement(source, "page-walk", config)
    flushBatchedOperations()
    expect(mocks.translateTextForPage).not.toHaveBeenCalled()

    await removeOrShowNodeTranslation(source, config)
    expect(mocks.translateTextForPage).toHaveBeenCalledTimes(requests)
  })

  describe("when page translation is turned off while a run of text waits", () => {
    const startAndStop = async (restart: () => void) => {
      const source = document.createElement("div")
      source.textContent = ENGLISH
      document.body.append(source)
      beginPageTranslationSession()
      const translated = translateNodes(
        [source.firstChild!],
        "walk-id",
        false,
        createConfig({}, mode),
      )
      endPageTranslationSession()
      restart()
      await translated
    }

    afterEach(() => void endPageTranslationSession())

    it("sends nothing any more", async () => {
      await startAndStop(() => {})
      expect(mocks.translateTextForPage).not.toHaveBeenCalled()
    })

    it("sends it for the session that has started since", async () => {
      await startAndStop(beginPageTranslationSession)
      expect(mocks.translateTextForPage).toHaveBeenCalledOnce()
    })
  })
})
