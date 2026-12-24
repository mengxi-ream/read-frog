// @vitest-environment jsdom
import type { PageMark } from "@read-frog/definitions"
import type { AnnotationRecord } from "../types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AnnotationController } from "../controller"
import { readPageHighlights } from "../page-highlights"
import { PageMarks } from "../page-marks"

// jsdom has no layout: the layer stands in, with the button that takes an annotation away.
const layer = vi.hoisted(() => ({ pressRemove: (_id: string) => {} }))
vi.mock("../layer", () => ({
  AnnotationLayer: class {
    constructor(options: { onRemove: (id: string) => void }) {
      layer.pressRemove = options.onRemove
    }

    set() {}
    delete() {}
    dispose() {}
    scheduleRelayout() {}
  },
}))

const ARTICLE = ["The decline of arts coverage was inexorable.", "Few critics wrote. Fewer read."]

/** A page's article as readfrog.app writes it: every word in an element of its own. */
function renderArticle() {
  document.body.innerHTML = ARTICLE.map((text, at) => {
    let index = 0
    const words = text.replace(/\w+/g, (word) => `<span data-word="${index++}">${word}</span>`)
    return `<p lang="en"><span data-text="p${at}">${words}</span></p>`
  }).join("")
}

const word = (at: string, index: number) => `[data-text="${at}"] [data-word="${index}"]`
const mark = (
  id: string,
  [at, from, to = from]: [string, number, number?],
  meaning?: string | null,
): PageMark => ({
  id,
  start: word(at, from),
  end: word(at, to),
  ...(meaning !== undefined && { highlight: { meaning } }),
})

let controller: AnnotationController
let pageMarks: PageMarks
const loadMeaning = vi.fn<(record: AnnotationRecord) => Promise<string | null>>()
const onTakenAway = vi.fn<(id: string) => void>()

/** Every annotation on the page: whose it is, its text, and the meaning under it. */
const drawn = () =>
  controller.registry.all().map(({ sourceId, surface, gloss }) => [sourceId, surface, gloss])
const settle = async () => await new Promise((resolve) => setTimeout(resolve))

function annotateAsReader(selector: string) {
  const range = document.createRange()
  range.selectNodeContents(document.querySelector(selector)!)
  const result = controller.annotate(range)
  if (!result.ok) throw new Error(`not annotated: ${result.reason}`)
  return result.record.id
}

beforeEach(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
  renderArticle()
  loadMeaning.mockReset().mockResolvedValue("loaded")
  onTakenAway.mockReset()
  controller = new AnnotationController({ removeLabel: "Remove" })
  pageMarks = new PageMarks(controller, { loadMeaning, onTakenAway })
})

afterEach(() => {
  pageMarks.dispose()
  controller.dispose()
  Reflect.deleteProperty(Range.prototype, "getClientRects")
  document.body.replaceChildren()
})

describe("the marks a page handed over", () => {
  it("shows the page's meaning as it is, and loads only one the page has none for", async () => {
    pageMarks.set([
      mark("a", ["p0", 6], "挡不住的"),
      mark("b", ["p0", 1], null),
      mark("c", ["p1", 0, 1]),
    ])
    expect(loadMeaning).toHaveBeenCalledOnce()
    await settle()
    expect(drawn()).toEqual([
      ["page", "inexorable", "挡不住的"],
      ["page", "decline", "loaded"],
    ])
  })

  it("keeps what is the same, and changes, adds and removes the rest", async () => {
    pageMarks.set([
      mark("a", ["p0", 6], "挡不住的"),
      mark("b", ["p0", 1], null),
      mark("c", ["p0", 3], "艺术"),
    ])
    await settle()
    const [first, second] = controller.registry.all()

    pageMarks.set([
      mark("d", ["p1", 1], "评论家"),
      mark("b", ["p0", 1], null),
      mark("a", ["p0", 6], "挡不住的"),
      mark("c", ["p0", 3, 4], "艺术报道"),
    ])
    await settle()

    expect(controller.registry.get(first!.id)).toBe(first)
    expect(controller.registry.get(second!.id)).toBe(second)
    expect(loadMeaning).toHaveBeenCalledOnce()
    expect(drawn().slice(2)).toEqual([
      ["page", "critics", "评论家"],
      ["page", "arts coverage", "艺术报道"],
    ])

    pageMarks.set([])
    expect(drawn()).toEqual([])
    expect(onTakenAway).not.toHaveBeenCalled()
  })

  it("leaves a selector that finds nothing, or isn't one, out of the rest", () => {
    pageMarks.set([
      { id: "a", start: "[[", end: "[[", highlight: { meaning: "x" } },
      mark("b", ["p9", 0], "x"),
      mark("c", ["p0", 6], "挡不住的"),
    ])
    expect(drawn()).toEqual([["page", "inexorable", "挡不住的"]])
  })

  it("tells the page of a highlight the reader took away, and does not bring it back", async () => {
    pageMarks.set([mark("a", ["p0", 6], "挡不住的")])
    layer.pressRemove(controller.registry.all()[0]!.id)
    expect(onTakenAway).toHaveBeenCalledExactlyOnceWith("a")

    // Sent before the page heard of it.
    pageMarks.set([mark("a", ["p0", 6], "挡不住的"), mark("b", ["p0", 1], "下降")])
    await settle()
    expect(drawn()).toEqual([["page", "decline", "下降"]])
    expect(pageMarks.highlights().map(({ text }) => text)).toEqual(["decline"])
  })

  it("never takes the reader's own annotation away: a mark over it waits until it is gone", async () => {
    const own = annotateAsReader(word("p0", 6))
    controller.setGloss(own, "reader's")

    pageMarks.set([mark("a", ["p0", 6], "挡不住的")])
    expect(drawn()).toEqual([["manual", "inexorable", "reader's"]])
    pageMarks.set([])
    pageMarks.set([mark("a", ["p0", 5, 6], "挡不住的")])
    expect(drawn()).toEqual([["manual", "inexorable", "reader's"]])

    layer.pressRemove(own)
    await settle()
    expect(drawn()).toEqual([["page", "was inexorable", "挡不住的"]])
    expect(onTakenAway).not.toHaveBeenCalled()
  })

  it("gives way to an annotation the reader makes over it, and asks for no meaning again", async () => {
    pageMarks.set([mark("a", ["p0", 6], null)])
    await settle()
    const own = annotateAsReader(word("p0", 6))
    await settle()
    expect(drawn()).toEqual([["manual", "inexorable", null]])
    expect(onTakenAway).not.toHaveBeenCalled()

    controller.remove(own)
    await settle()
    expect(drawn()).toEqual([["page", "inexorable", "loaded"]])
    expect(loadMeaning).toHaveBeenCalledOnce()
  })

  it("draws one of two marks that overlap, and the other once that is gone", async () => {
    const phrase = mark("a", ["p0", 3, 4], "艺术报道")
    const inside = mark("b", ["p0", 4], "报道")
    pageMarks.set([phrase, inside])
    await settle()
    expect(drawn()).toEqual([["page", "arts coverage", "艺术报道"]])

    pageMarks.set([inside])
    expect(drawn()).toEqual([["page", "coverage", "报道"]])
  })

  it("draws a mark again once its text is back, as after a translation shown in its place", async () => {
    pageMarks.set([mark("a", ["p0", 6], "挡不住的")])
    document.body.innerHTML = "<p>译文</p>"
    await settle()
    expect(drawn()).toEqual([])

    renderArticle()
    await settle()
    expect(drawn()).toEqual([["page", "inexorable", "挡不住的"]])
    expect(onTakenAway).not.toHaveBeenCalled()
  })

  it("keeps the line under a word no meaning came for", async () => {
    loadMeaning.mockResolvedValue(null)
    pageMarks.set([mark("a", ["p0", 6], null)])
    await settle()
    expect(drawn()).toEqual([["page", "inexorable", ""]])
  })
})

describe("the marks for Chat", () => {
  it("has them drawn or not, each text once, and none the reader annotated too", () => {
    const own = annotateAsReader(word("p0", 1))
    controller.setGloss(own, "reader's")
    pageMarks.set([
      mark("own", ["p0", 1], "下降"),
      mark("key", ["p0", 6]),
      mark("word", ["p0", 6], "挡不住的"),
      mark("undrawn", ["p1", 1]),
    ])

    expect(readPageHighlights(controller.registry).map(({ text }) => text)).toEqual(["decline"])
    expect(pageMarks.highlights()).toEqual([
      {
        id: "page:key",
        text: "inexorable",
        shown: "挡不住的",
        sentence: "The decline of arts coverage was inexorable.",
      },
      { id: "page:undrawn", text: "critics", sentence: "Few critics wrote." },
    ])
  })

  it("gives a passage without the sentence around it, which would say it again", () => {
    pageMarks.set([
      // From its first word to its last: the full stop is no part of it.
      mark("sentence", ["p0", 0, 6]),
      mark("paragraph", ["p1", 0, 4]),
      { id: "both", start: word("p0", 5), end: word("p1", 2) },
    ])
    expect(pageMarks.highlights()).toEqual([
      { id: "page:sentence", text: "The decline of arts coverage was inexorable", sentence: "" },
      { id: "page:paragraph", text: "Few critics wrote. Fewer read", sentence: "" },
      {
        id: "page:both",
        text: expect.stringMatching(/^was inexorable\..*wrote$/),
        sentence: expect.any(String),
      },
    ])
  })
})
