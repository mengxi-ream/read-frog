// @vitest-environment jsdom
// A translation that runs the other way than the page's text: on which side it
// starts, and what the page is left with once it is gone.

import type { LanguageTag } from "@read-frog/definitions"
import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  BLOCK_ATTRIBUTE,
  BLOCK_CONTENT_CLASS,
  CONTENT_WRAPPER_CLASS,
  PARAGRAPH_ATTRIBUTE,
} from "@/utils/constants/dom-labels"
import { flushBatchedOperations } from "../../../dom/batch-dom"
import { removeAllTranslatedWrapperNodes } from "../../dom/translation-cleanup"
import { translateNodesBilingualMode, translateNodeTranslationOnlyMode } from "../translation-modes"

const { mockTranslateTextForPage } = vi.hoisted(() => ({
  mockTranslateTextForPage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/host/translate/filter-small-paragraph", () => ({
  shouldFilterSmallParagraph: async () => false,
}))

vi.mock("@/utils/host/translate/translate-variants", () => ({
  translateTextForPage: mockTranslateTextForPage,
}))

vi.mock("@/utils/host/translate/target-language-skip", () => ({
  shouldSkipAsTargetLanguage: async () => false,
}))

// Read from disk: an imported stylesheet is empty in tests.
const PRESET_CSS = readFileSync(
  path.resolve("src/assets/styles/translation-node-preset.css"),
  "utf8",
)

const TEXT =
  "The first public version was released in October 2012, after two years of work in private."

const into = (targetCode: LanguageTag) => ({
  ...DEFAULT_CONFIG,
  language: { ...DEFAULT_CONFIG.language, targetCode },
})

/** A page of one paragraph; `body` is the attributes of its <body>. */
function openPage(body: string, paragraph: string): HTMLElement {
  document.documentElement.innerHTML = `<head><style>${PRESET_CSS}</style></head><body ${body}>${paragraph}</body>`
  const element = document.querySelector<HTMLElement>("#text")!
  element.setAttribute(BLOCK_ATTRIBUTE, "")
  element.setAttribute(PARAGRAPH_ATTRIBUTE, "")
  return element
}

async function translationOnly(nodes: ChildNode[], targetCode: LanguageTag, walkId = "walk") {
  await translateNodeTranslationOnlyMode(nodes, walkId, into(targetCode))
  flushBatchedOperations()
}

const wrapper = () => document.querySelector<HTMLElement>(`.${CONTENT_WRAPPER_CLASS}`)

beforeEach(() => {
  mockTranslateTextForPage.mockReset().mockResolvedValue("ترجمة")
})

afterEach(() => {
  removeAllTranslatedWrapperNodes(document)
  flushBatchedOperations()
  document.documentElement.innerHTML = ""
  document.documentElement.removeAttribute("dir")
})

describe("the side a translation under its paragraph starts on", () => {
  it.each([
    ["its own, where the page says left", 'style="text-align:left"', "", "ar", "start"],
    ["its own, on a page from the right", 'dir="rtl" style="text-align:right"', "", "en", "start"],
    // Not where the page's language starts: a column of prices means the right.
    ["the page's, in a right-aligned cell", "", "text-align:right", "zh-Hans", "right"],
    ["the page's, in the middle", "", "text-align:center", "ar", "center"],
  ] as const)("is %s", async (_, body, style, targetCode, textAlign) => {
    const paragraph = openPage(body, `<p id="text" style="${style}">${TEXT}</p>`)
    mockTranslateTextForPage.mockResolvedValue(`${TEXT} translated`)

    await translateNodesBilingualMode([paragraph], "walk", into(targetCode))

    const translation = paragraph.querySelector(`.${BLOCK_CONTENT_CLASS}`)!
    expect(getComputedStyle(translation).textAlign).toBe(textAlign)
  })
})

describe("a translation in place of the page's text", () => {
  it("starts on its own side, and leaves the paragraph as it was", async () => {
    const paragraph = openPage('style="text-align:left"', `<p id="text">${TEXT}</p>`)
    const before = paragraph.outerHTML

    await translationOnly([paragraph], "ar")
    expect(wrapper()).toBeNull()
    expect(getComputedStyle(paragraph).direction).toBe("rtl")
    expect(getComputedStyle(paragraph).textAlign).toBe("start")

    removeAllTranslatedWrapperNodes(document)
    flushBatchedOperations()
    expect(paragraph.outerHTML).toBe(before)
  })

  // The plain text the model answers with here can't be put into the site's
  // own text nodes, so a wrapper stands in for them.
  describe("with markup in it", () => {
    const MARKED = `A <b>high-level</b> language.`

    it("gets lines of its own where it is alone", async () => {
      const paragraph = openPage('style="text-align:left"', `<p id="text">${MARKED}</p>`)
      const before = paragraph.outerHTML

      await translationOnly([paragraph], "ar")
      expect(getComputedStyle(wrapper()!)).toMatchObject({
        display: "block",
        direction: "rtl",
        textAlign: "start",
      })

      removeAllTranslatedWrapperNodes(document)
      flushBatchedOperations()
      expect(paragraph.outerHTML).toBe(before)
    })

    it("stays in the line where the block holds more", async () => {
      const block = openPage("", `<div id="text">${MARKED}<br>${MARKED}</div>`)

      await translationOnly([...block.childNodes].slice(0, 3), "ar")
      expect(getComputedStyle(wrapper()!).display).toBe("inline")
    })

    it.each([
      ["runs the same way", "", "zh-Hans"],
      ["is a row of the site's own layout", "display:flex", "ar"],
    ] as const)("has no box where its block %s", async (_, style, targetCode) => {
      const paragraph = openPage("", `<p id="text" style="${style}">${MARKED}</p>`)

      await translationOnly([paragraph], targetCode)
      expect(getComputedStyle(wrapper()!).display).toBe("contents")
    })

    it("keeps its direction when it replaces a translation that needed no wrapper", async () => {
      const paragraph = openPage("", `<p id="text">${MARKED}</p>`)
      mockTranslateTextForPage.mockResolvedValueOnce("لغة <b>عالية المستوى</b>.")
      await translationOnly([paragraph], "ar", "walk-1")
      expect(wrapper()).toBeNull()
      expect(paragraph.dir).toBe("rtl")

      await translationOnly([paragraph], "ar", "walk-2")
      expect(paragraph.dir).toBe("")
      expect(getComputedStyle(wrapper()!)).toMatchObject({ display: "block", direction: "rtl" })
    })
  })

  // A read after a write restyles the page: see translation-modes-style-reads.test.ts.
  it("reads no style while translations go in", async () => {
    const paragraphs = [`<p id="text">${TEXT}</p>`, `<p>A <b>high-level</b> language.</p>`]
    openPage('style="text-align:left"', paragraphs.join(""))
    await Promise.all(
      [...document.querySelectorAll("p")].map((paragraph) =>
        translateNodeTranslationOnlyMode([paragraph], "walk", into("ar")),
      ),
    )
    const read = vi.spyOn(window, "getComputedStyle")

    flushBatchedOperations()

    expect(read).not.toHaveBeenCalled()
    read.mockRestore()
    expect(getComputedStyle(wrapper()!).display).toBe("block")
  })
})
