// @vitest-environment jsdom

import type { PageTranslationRequestOptions } from "../../translate-variants"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BLOCK_ATTRIBUTE, PARAGRAPH_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { flushBatchedOperations } from "@/utils/host/dom/batch-dom"
import { removeAllTranslatedWrapperNodes } from "../../dom/translation-cleanup"
import { getDiagnosedParagraphs, resetParagraphDiagnosis } from "../../paragraph-diagnosis"
import { translateNodesBilingualMode, translateNodeTranslationOnlyMode } from "../translation-modes"

const { mockShouldFilterSmallParagraph, mockGetLanguageSkipReason, mockTranslateTextForPage } =
  vi.hoisted(() => ({
    mockShouldFilterSmallParagraph: vi.fn<(...args: any[]) => Promise<boolean>>(),
    mockGetLanguageSkipReason: vi.fn<(...args: any[]) => Promise<string | null>>(),
    mockTranslateTextForPage:
      vi.fn<
        (text: string, format: string, options?: PageTranslationRequestOptions) => Promise<string>
      >(),
  }))

vi.mock("@/utils/host/translate/filter-small-paragraph", () => ({
  shouldFilterSmallParagraph: mockShouldFilterSmallParagraph,
}))

vi.mock("@/utils/host/translate/language-skip", () => ({
  getLanguageSkipReason: mockGetLanguageSkipReason,
}))

vi.mock("@/utils/host/translate/translate-variants", () => ({
  translateTextForPage: mockTranslateTextForPage,
}))

const SOURCE_TEXT = "A paragraph that page translation looks at"

function createSource(): HTMLElement {
  const source = document.createElement("div")
  source.textContent = SOURCE_TEXT
  source.setAttribute(BLOCK_ATTRIBUTE, "")
  source.setAttribute(PARAGRAPH_ATTRIBUTE, "")
  document.body.append(source)
  return source
}

const MODES = [
  ["bilingual", (nodes: ChildNode[]) => translateNodesBilingualMode(nodes, "walk", DEFAULT_CONFIG)],
  [
    "translation only",
    async (nodes: ChildNode[]) => {
      await translateNodeTranslationOnlyMode(nodes, "walk", DEFAULT_CONFIG)
      // The translation replaces the original, and is settled, with the next batch of DOM writes.
      flushBatchedOperations()
    },
  ],
] as const

describe.each(MODES)("%s mode records why a paragraph stays as it was", (_, translate) => {
  beforeEach(() => {
    document.body.replaceChildren()
    resetParagraphDiagnosis()
    mockShouldFilterSmallParagraph.mockReset().mockResolvedValue(false)
    mockGetLanguageSkipReason.mockReset().mockResolvedValue(null)
    mockTranslateTextForPage.mockReset().mockResolvedValue("Un paragraphe traduit")
  })

  afterEach(() => {
    removeAllTranslatedWrapperNodes(document)
  })

  function verdictOf(source: HTMLElement) {
    return getDiagnosedParagraphs().find(({ first }) => source.contains(first))?.verdict
  }

  it("records a translated paragraph", async () => {
    const source = createSource()
    await translate([source])
    expect(verdictOf(source)).toBe("translated")
  })

  it.each([
    ["tooShort", () => mockShouldFilterSmallParagraph.mockResolvedValue(true)],
    ["targetLanguage", () => mockGetLanguageSkipReason.mockResolvedValue("targetLanguage")],
    ["skipLanguage", () => mockGetLanguageSkipReason.mockResolvedValue("skipLanguage")],
  ])("records a paragraph skipped as %s, without sending it", async (verdict, setUpSkip) => {
    setUpSkip()
    const source = createSource()

    await translate([source])

    expect(verdictOf(source)).toBe(verdict)
    expect(mockTranslateTextForPage).not.toHaveBeenCalled()
  })

  it("keeps the reason the translation step gave for an empty answer", async () => {
    mockTranslateTextForPage.mockImplementation(async (_text, _format, options) => {
      options?.diagnosis?.untranslated("noTranslationNeeded")
      return ""
    })
    const source = createSource()

    await translate([source])

    expect(verdictOf(source)).toBe("noTranslationNeeded")
  })

  it("outlines an inline run by its own nodes, not the block around it", async () => {
    // Shaped like the run, so translation-only mode swaps it in place; a run it
    // cannot align moves into a wrapper, where the overlay loses it (known gap).
    mockTranslateTextForPage.mockResolvedValue(
      "Lisez <b>les notes de version</b> avant la mise à jour",
    )
    const container = document.createElement("div")
    container.innerHTML = "Read <b>the release notes</b> before you upgrade"
    document.body.append(container)
    const run = [...container.childNodes]

    await translate(run)

    expect(getDiagnosedParagraphs()).toEqual([
      { key: expect.any(String), verdict: "translated", first: run[0], last: run.at(-1) },
    ])
  })

  it("gives the whitespace between two blocks no verdict", async () => {
    const gap = document.createTextNode("\n    ")
    document.body.append(gap)

    await translate([gap])

    expect(getDiagnosedParagraphs()).toEqual([])
  })

  it("records a failed request", async () => {
    mockTranslateTextForPage.mockRejectedValue(new Error("Service unavailable"))
    const source = createSource()

    await translate([source])

    expect(verdictOf(source)).toBe("error")
  })
})

describe("bilingual mode", () => {
  beforeEach(() => {
    document.body.replaceChildren()
    resetParagraphDiagnosis()
    mockShouldFilterSmallParagraph.mockReset().mockResolvedValue(false)
    mockGetLanguageSkipReason.mockReset().mockResolvedValue(null)
  })

  it("records a translation that only repeats the original", async () => {
    mockTranslateTextForPage.mockReset().mockResolvedValue(SOURCE_TEXT)
    const source = createSource()

    await translateNodesBilingualMode([source], "walk", DEFAULT_CONFIG)

    expect(getDiagnosedParagraphs()).toEqual([
      { key: expect.any(String), verdict: "sameAsSource", first: source, last: source },
    ])
  })
})

describe("translation only mode", () => {
  beforeEach(() => {
    document.body.replaceChildren()
    resetParagraphDiagnosis()
    mockShouldFilterSmallParagraph.mockReset().mockResolvedValue(false)
    mockGetLanguageSkipReason.mockReset().mockResolvedValue(null)
  })

  afterEach(() => {
    removeAllTranslatedWrapperNodes(document)
  })

  it("does not count a paragraph the page changed while its translation was out", async () => {
    const source = createSource()
    mockTranslateTextForPage.mockReset().mockImplementation(async () => {
      source.firstChild!.textContent = "A paragraph the page rewrote meanwhile"
      return "Un paragraphe traduit"
    })

    await translateNodeTranslationOnlyMode([source], "walk", DEFAULT_CONFIG)
    flushBatchedOperations()

    expect(source.textContent).toBe("A paragraph the page rewrote meanwhile")
    expect(getDiagnosedParagraphs()).toEqual([])
  })
})
