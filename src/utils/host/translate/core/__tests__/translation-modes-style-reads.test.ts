// @vitest-environment jsdom
// Bilingual page translation reads the white-space and display that pick a
// paragraph's layout before it puts anything into the page. With no minimum
// word count, the paragraphs of one intersection batch come back from the skip
// check in the same task, so a read after each paragraph's wrapper makes the
// browser restyle once per paragraph. On a page whose :has() rules restyle the
// whole document for any insertion (a long careers page, reported by a
// customer), that held the main thread for seconds and Chrome called the page
// unresponsive. A minimum word count (set by the X, Reddit, Stack Overflow and
// Amazon site rules, among others) makes the skip check ask the background
// once per paragraph, so each comes back in a task of its own. Block layouts
// still measure the inserted translation afterwards (its line height, and
// whether a float pushed it down), so the read-order test uses short texts,
// which take the inline layout. (translationOnly queues its wrappers for the
// next frame, so its reads never followed one.)

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  BLOCK_ATTRIBUTE,
  CONTENT_WRAPPER_CLASS,
  PARAGRAPH_ATTRIBUTE,
} from "@/utils/constants/dom-labels"
import { removeAllTranslatedWrapperNodes } from "../../dom/translation-cleanup"
import { translateNodesBilingualMode } from "../translation-modes"

const { mockShouldFilterSmallParagraph, mockTranslateTextForPage, mockShouldSkipAsTargetLanguage } =
  vi.hoisted(() => ({
    mockShouldFilterSmallParagraph: vi.fn<(...args: any[]) => any>(),
    mockTranslateTextForPage: vi.fn<(...args: any[]) => any>(),
    mockShouldSkipAsTargetLanguage: vi.fn<(...args: any[]) => any>(),
  }))

vi.mock("@/utils/host/translate/filter-small-paragraph", () => ({
  shouldFilterSmallParagraph: mockShouldFilterSmallParagraph,
}))

vi.mock("@/utils/host/translate/translate-variants", () => ({
  translateTextForPage: mockTranslateTextForPage,
}))

vi.mock("@/utils/host/translate/target-language-skip", () => ({
  shouldSkipAsTargetLanguage: mockShouldSkipAsTargetLanguage,
}))

function createParagraph(text: string, style = ""): HTMLElement {
  const paragraph = document.createElement("div")
  paragraph.textContent = text
  paragraph.setAttribute(BLOCK_ATTRIBUTE, "")
  paragraph.setAttribute(PARAGRAPH_ATTRIBUTE, "")
  if (style) paragraph.setAttribute("style", style)
  document.body.append(paragraph)
  return paragraph
}

function countWrappers(): number {
  return document.querySelectorAll(`.${CONTENT_WRAPPER_CLASS}`).length
}

/** How many wrappers were in the page at each getComputedStyle call. */
function recordStyleReads(): number[] {
  const wrappersAtEachRead: number[] = []
  const getComputedStyle = window.getComputedStyle.bind(window)
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudoElement) => {
    wrappersAtEachRead.push(countWrappers())
    return getComputedStyle(element, pseudoElement)
  })
  return wrappersAtEachRead
}

describe("page translation style reads", () => {
  beforeEach(() => {
    document.body.replaceChildren()
    mockShouldFilterSmallParagraph.mockReset().mockResolvedValue(false)
    mockShouldSkipAsTargetLanguage.mockReset().mockResolvedValue(false)
    mockTranslateTextForPage.mockReset().mockResolvedValue("译文")
  })

  afterEach(() => {
    vi.restoreAllMocks()
    removeAllTranslatedWrapperNodes(document)
  })

  it("reads a bilingual batch's styles before the first wrapper goes in", async () => {
    // Short texts take the inline layout, which measures nothing after insertion.
    const paragraphs = ["Open roles", "Apply now", "Data center"].map((text) =>
      createParagraph(text),
    )
    const wrappersAtEachRead = recordStyleReads()

    await Promise.all(
      paragraphs.map((paragraph) =>
        translateNodesBilingualMode([paragraph], "walk", DEFAULT_CONFIG),
      ),
    )

    expect(countWrappers()).toBe(3)
    expect(wrappersAtEachRead.length).toBeGreaterThan(0)
    expect(wrappersAtEachRead.filter((wrappers) => wrappers > 0)).toEqual([])
  })

  it("still tells the provider when a bilingual paragraph keeps its line breaks", async () => {
    const paragraph = createParagraph("First line\nSecond line", "white-space: pre-wrap")

    await translateNodesBilingualMode([paragraph], "walk", DEFAULT_CONFIG)

    expect(mockTranslateTextForPage).toHaveBeenCalledOnce()
    expect(mockTranslateTextForPage.mock.calls[0]![2]).toMatchObject({ preserveLineBreaks: true })
  })
})
