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

const { mockShouldFilterSmallParagraph, mockTranslateTextForPage } = vi.hoisted(() => ({
  mockShouldFilterSmallParagraph: vi.fn<() => Promise<boolean>>(async () => false),
  mockTranslateTextForPage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/host/translate/filter-small-paragraph", () => ({
  shouldFilterSmallParagraph: mockShouldFilterSmallParagraph,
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

/** More than one line. */
const TEXT =
  "The first public version was released in October 2012, after two years of work in private."

const MARKED = `The <b>first</b>${TEXT.slice("The first".length)}`

/** One line. */
const LINE = "A high-level language."

const MARKED_LINE = "A <b>high-level</b> language."

const NO_MARKER = '<ul style="list-style: none">'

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

/** Where the boxes of a text are on the page: jsdom lays nothing out. */
function layOut(getBoxes: (text: Node) => DOMRect[]) {
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value(this: Range) {
      return getBoxes(this.startContainer)
    },
  })
}

/** 40 letters to a line, and a new line at a block or a <br>. */
function boxesOf(text: Node): DOMRect[] {
  const nodes = document.createTreeWalker(document.body)
  let letters = 0
  while (nodes.nextNode() && nodes.currentNode !== text) {
    const node = nodes.currentNode
    if (node instanceof Text) letters += node.length
    else if (node instanceof Element && node.matches("br, div, p, li")) {
      letters = Math.ceil(letters / 40) * 40
    }
  }
  const line = Math.floor(letters / 40)
  const lines = Math.ceil((letters + text.textContent!.length) / 40) - line
  return Array.from({ length: lines }, (_, index) => new DOMRect(0, (line + index) * 24, 300, 18))
}

const wrapper = () => document.querySelector<HTMLElement>(`.${CONTENT_WRAPPER_CLASS}`)

beforeEach(() => {
  mockTranslateTextForPage.mockReset().mockResolvedValue("ترجمة")
  layOut(boxesOf)
})

afterEach(() => {
  Reflect.deleteProperty(Range.prototype, "getClientRects")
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

  it("is what the user's own CSS says", async () => {
    const paragraph = openPage('style="text-align:left"', `<p id="text">${TEXT}</p>`)
    mockTranslateTextForPage.mockResolvedValue(`${TEXT} translated`)
    const config = into("ar")
    config.pageTranslation = {
      ...config.pageTranslation,
      translationNodeStyle: {
        ...config.pageTranslation.translationNodeStyle,
        isCustom: true,
        customCSS: `[data-read-frog-custom-translation-style="custom"] { text-align: center; }`,
      },
    }

    await translateNodesBilingualMode([paragraph], "walk", config)

    const translation = paragraph.querySelector(`.${BLOCK_CONTENT_CLASS}`)!
    expect(getComputedStyle(translation).textAlign).toBe("center")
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

  it.each([
    ["its own, over what the page says", "start", `<p id="text">${TEXT}</p>`],
    ["its own, beside a bullet too", "start", `<ul><li><p id="text">${TEXT}</p></li></ul>`],
    // One line would leave behind what stands beside it.
    ["the page's, in one line", "left", `<p id="text">${LINE}</p>`],
    [
      "the page's, in one line of a list item",
      "left",
      `${NO_MARKER}<li id="text">${LINE}</li></ul>`,
    ],
    ["its marker's", "start", `<ul><li id="text">${LINE}</li></ul>`],
    [
      "its marker's, in a list in a list",
      "start",
      `<ul><li><ul><li id="text">${LINE}</li></ul></li></ul>`,
    ],
    [
      "its marker's, where that is an image",
      "start",
      `<ul style="list-style: none url(a.png)"><li id="text">${LINE}</li></ul>`,
    ],
    // `end` would turn with the text.
    [
      "the page's, where it says the end",
      "start",
      `<p id="text" style="text-align:end">${LINE}</p>`,
    ],
  ])("starts on a side that is %s", async (_, textAlign, html) => {
    // jsdom leaves the `match-parent` that a list item has; browsers give the side.
    const side = "<style>li { text-align: left; }</style>"
    const text = openPage('style="text-align:left"', side + html)
    await translationOnly([text], "ar")
    const { direction, textAlign: after } = getComputedStyle(text)
    expect([direction, after]).toEqual(["rtl", textAlign])
  })

  // As browsers give it where its words run both ways.
  it("is in one line, though that is in two boxes", async () => {
    layOut(() => [new DOMRect(0, 3, 60, 18), new DOMRect(60, 1, 90, 22)])
    const text = openPage('style="text-align:left"', `<p id="text">${LINE}</p>`)
    await translationOnly([text], "ar")
    expect([text.dir, getComputedStyle(text).textAlign]).toEqual(["rtl", "left"])
  })

  // As in headlines: a box is as high as its font, and its line may be lower.
  it("is in two lines, though these are set close together", async () => {
    layOut(() => [new DOMRect(0, 0, 300, 47), new DOMRect(0, 40, 200, 47)])
    const text = openPage('style="text-align:left"', `<h2 id="text">${TEXT}</h2>`)
    await translationOnly([text], "ar")
    expect([text.dir, getComputedStyle(text).textAlign]).toEqual(["rtl", "start"])
  })

  it.each([
    ["stays from left to right", "ltr", "<pre>ls</pre>", "ترجمة<pre>ls</pre>"],
    ["does so in our wrapper", "ltr", "<pre>ls</pre>", "<i>ترجمة</i><pre>ls</pre>"],
    ["is as its own `dir` says", "rtl", '<pre dir="rtl">ls</pre>', 'ترجمة<pre dir="rtl">ls</pre>'],
    ["is as the page says", "rtl", "<pre>ls</pre>", "ترجمة<pre>ls</pre>", "pre{direction:rtl}"],
  ])("runs its own way, and code in it %s", async (_, direction, code, answer, css = "") => {
    mockTranslateTextForPage.mockResolvedValue(answer)
    const text = openPage("", `<style>${css}</style><div id="text">${TEXT}${code}</div>`)
    await translationOnly([...text.childNodes], "ar")
    expect(getComputedStyle(wrapper() ?? text).direction).toBe("rtl")
    expect(getComputedStyle(text.querySelector("pre")!).direction).toBe(direction)
  })

  const LEFT = 'style="text-align:left"'

  // A run ends at a <br> or a block.
  it.each([
    ["another short one", `${LINE}<br>${LINE}`],
    ["a long block", `${LINE}<p ${BLOCK_ATTRIBUTE}>${TEXT}</p>`],
  ])("stays on the page's side, in one line above %s", async (_, html) => {
    const text = openPage(LEFT, `<div id="text">${html}</div>`)
    await translationOnly([text.firstChild!], "ar")
    expect([text.dir, getComputedStyle(text).textAlign]).toEqual(["rtl", "left"])
  })

  it.each([
    ["long one, then the short one", [2, 0]],
    ["short one, then the long one", [0, 2]],
  ])("moves the whole element for one long text: the %s", async (_, order) => {
    const text = openPage(LEFT, `<div id="text">${LINE}<br>${TEXT}</div>`)
    const before = text.outerHTML
    const runs = [...text.childNodes]
    for (const index of order) await translationOnly([runs[index]!], "ar")
    expect([text.dir, getComputedStyle(text).textAlign]).toEqual(["rtl", "start"])

    removeAllTranslatedWrapperNodes(document)
    flushBatchedOperations()
    expect(text.outerHTML).toBe(before)
  })

  it("moves a text of several paragraphs, though each is short", async () => {
    const text = openPage(LEFT, `<div id="text" style="white-space: pre-line">One.\n\nTwo.</div>`)
    await translationOnly([text], "ar")
    expect(mockTranslateTextForPage).toHaveBeenCalledTimes(2)
    expect([text.dir, getComputedStyle(text).textAlign]).toEqual(["rtl", "start"])
  })

  // A page can have thousands of lines in one element.
  it("measures each of the texts of an element once", async () => {
    const text = openPage(LEFT, `<div id="text">${Array(20).fill(LINE).join("<br>")}</div>`)
    const lines = [...text.childNodes].filter((node) => node instanceof Text)
    const measure = vi.spyOn(Range.prototype, "getClientRects")
    await Promise.all(lines.map((line) => translationOnly([line], "ar")))
    expect(measure).toHaveBeenCalledTimes(20)
    measure.mockRestore()
  })

  it.each([
    ["in the middle, in a centred block", "center", LEFT, 'style="text-align:center"', TEXT],
    ["in the middle, with markup in it", "center", LEFT, 'style="text-align:center"', MARKED],
    ["on its own side, in a block that says left", "start", LEFT, LEFT, TEXT],
    [
      "on its own side, in an English block of an Arabic page",
      "start",
      'dir="rtl"',
      `dir="ltr" ${LEFT}`,
      MARKED,
    ],
  ])(
    "starts %s, when the site adds it to a translated one",
    async (_, textAlign, body, block, html) => {
      const around = openPage(body, `<div id="text">${TEXT}</div>`)
      await translationOnly([around], "ar")
      around.insertAdjacentHTML("beforeend", `<p ${block}>${html}</p>`)
      const added = around.querySelector("p")!
      added.setAttribute(BLOCK_ATTRIBUTE, "")
      added.setAttribute(PARAGRAPH_ATTRIBUTE, "")

      await translationOnly([added], "ar", "walk-2")
      const text = getComputedStyle(wrapper() ?? added)
      expect([text.direction, text.textAlign]).toEqual(["rtl", textAlign])
    },
  )

  it("doesn't go in where the site has changed the text since", async () => {
    const paragraph = openPage('style="text-align:left"', `<p id="text">${MARKED}</p>`)
    mockShouldFilterSmallParagraph.mockImplementationOnce(async () => {
      paragraph.replaceChildren("Something else.")
      return false
    })
    await translationOnly([paragraph], "ar")
    expect(paragraph.textContent).toBe("Something else.")
  })

  // The plain text the model answers with here can't be put into the site's
  // own text nodes, so a wrapper stands in for them.
  describe("with markup in it", () => {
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

    // Wikipedia's site rule, and others: off screen, a block would have no height.
    it("keeps its height where a site rule says `content-visibility: auto`", async () => {
      const rule = `<style>.${CONTENT_WRAPPER_CLASS} { content-visibility: auto; }</style>`
      await translationOnly([openPage("", `${rule}<p id="text">${MARKED}</p>`)], "ar")
      const { display } = getComputedStyle(wrapper()!)
      expect([display, wrapper()!.style.getPropertyValue("content-visibility")]).toEqual([
        "block",
        "visible",
      ])
    })

    it("stays in the line where the block holds more", async () => {
      const block = openPage("", `<div id="text">${MARKED}<br>${MARKED}</div>`)

      await translationOnly([...block.childNodes].slice(0, 3), "ar")
      expect(getComputedStyle(wrapper()!).display).toBe("inline")
    })

    // A block there would part the text from what stands beside it.
    it.each([
      [
        "beside a checkbox",
        `<label><input type="checkbox"> <span id="text">${MARKED}</span></label>`,
      ],
      ["beside a list's marker", `<ul><li id="text">${MARKED}</li></ul>`],
      [
        "beside a <summary>'s triangle",
        `<details><summary id="text">${MARKED}</summary></details>`,
      ],
      [
        "beside what CSS puts before it",
        `<style>p::before { content: "✓ "; }</style><p id="text">${MARKED}</p>`,
      ],
      ["when it is the only one", `<p id="text">${MARKED_LINE}</p>`],
    ])("stays in the line %s", async (_, html) => {
      await translationOnly([openPage("", html)], "ar")
      expect(getComputedStyle(wrapper()!)).toMatchObject({ display: "inline", direction: "rtl" })
    })

    it("stays in the line when only what a screen reader gets is long", async () => {
      const link = openPage("", `<p id="text">Read more <span>${TEXT}</span></p>`)
      // jsdom has no boxes.
      Object.defineProperty(link.querySelector("span"), "offsetWidth", { value: 1 })
      await translationOnly([link], "ar")
      expect(getComputedStyle(wrapper()!).display).toBe("inline")
    })

    it.each([
      ["a list has no markers", `${NO_MARKER}<li id="text">${MARKED}</li></ul>`],
      ["the marker is not its own", `<ul><li><p id="text">${MARKED}</p></li></ul>`],
      [
        "its line ends at a tag",
        `<p id="text">The first public version<b> was released in</b><i> October 2012.</i></p>`,
      ],
      [
        "CSS only clears floats",
        `<style>p::after { content: ""; display: table; }</style><p id="text">${MARKED}</p>`,
      ],
    ])("gets lines of its own where %s", async (_, html) => {
      await translationOnly([openPage("", html)], "ar")
      expect(getComputedStyle(wrapper()!).display).toBe("block")
    })

    it.each([
      ["runs the same way", "", "zh-Hans"],
      ["is a row of the site's own layout", "display:flex", "ar"],
    ] as const)("has no box where its block %s", async (_, style, targetCode) => {
      const paragraph = openPage("", `<p id="text" style="${style}">${MARKED}</p>`)

      await translationOnly([paragraph], targetCode)
      expect(getComputedStyle(wrapper()!).display).toBe("contents")
    })

    it.each([
      ["needed no wrapper", MARKED, TEXT.slice("The first".length)],
      ["was shorter until the site wrote more", MARKED_LINE, ` language. ${TEXT}`],
    ])("keeps its direction when it replaces one that %s", async (_, before, end) => {
      const paragraph = openPage('style="text-align:left"', `<p id="text">${before}</p>`)
      mockTranslateTextForPage.mockResolvedValue("لغة <b>عالية المستوى</b>.")
      await translationOnly([paragraph], "ar", "walk-1")
      // As React does, in the text node that is there.
      ;(paragraph.lastChild as Text).data = end
      await translationOnly([paragraph], "ar", "walk-2")
      expect(wrapper()).toBeNull()
      expect([paragraph.dir, getComputedStyle(paragraph).textAlign]).toEqual(["rtl", "start"])

      mockTranslateTextForPage.mockResolvedValue("ترجمة")
      await translationOnly([paragraph], "ar", "walk-3")
      expect(paragraph.dir).toBe("")
      expect(getComputedStyle(wrapper()!)).toMatchObject({
        display: "block",
        direction: "rtl",
        textAlign: "start",
      })
    })
  })

  // A read after a write lays the page out again: see translation-modes-style-reads.test.ts.
  it.each([
    ["for the first time", [["ترجمة", 2]]],
    [
      "over ones that needed no wrapper",
      [
        ["لغة <b>عالية المستوى</b>.", 0],
        ["ترجمة", 2],
      ],
    ],
  ] as const)("measures nothing while translations go in %s", async (_, passes) => {
    const marked = `<p>${MARKED}</p>`
    openPage('style="text-align:left"', `<p id="text">${TEXT}</p>${marked}${marked}`)
    for (const [answer, wrappers] of passes) {
      mockTranslateTextForPage.mockResolvedValue(answer)
      await Promise.all(
        [...document.querySelectorAll("p")].map((paragraph) =>
          translateNodeTranslationOnlyMode([paragraph], answer, into("ar")),
        ),
      )
      const readStyle = vi.spyOn(window, "getComputedStyle")
      const readLines = vi.spyOn(Range.prototype, "getClientRects")

      flushBatchedOperations()

      expect(readStyle).not.toHaveBeenCalled()
      expect(readLines).not.toHaveBeenCalled()
      readStyle.mockRestore()
      readLines.mockRestore()
      expect(document.querySelectorAll(`.${CONTENT_WRAPPER_CLASS}`)).toHaveLength(wrappers)
    }
    expect(getComputedStyle(wrapper()!).display).toBe("block")
  })
})
