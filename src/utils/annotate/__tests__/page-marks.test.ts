// @vitest-environment jsdom
import type { PageMark } from "@read-frog/definitions"
import type { LookedUpMeaning, PageMarksOptions } from "../page-marks"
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
/** Given to Chat only. */
const mark = (id: string, [at, from, to = from]: [string, number, number?]): PageMark => ({
  id,
  start: word(at, from),
  end: word(at, to),
})
const drawnMark = (...args: Parameters<typeof mark>): PageMark => ({
  ...mark(...args),
  highlight: true,
})

let controller: AnnotationController
let pageMarks: PageMarks
const loadMeaning = vi.fn<PageMarksOptions["loadMeaning"]>()
const onMeaning = vi.fn<PageMarksOptions["onMeaning"]>()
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
  loadMeaning.mockReset().mockImplementation(async ({ text }) => ({ meaning: `(${text})` }))
  onMeaning.mockReset()
  onTakenAway.mockReset()
  controller = new AnnotationController({ removeLabel: "Remove" })
  pageMarks = new PageMarks(controller, { loadMeaning, onMeaning, onTakenAway })
})

afterEach(() => {
  pageMarks.dispose()
  controller.dispose()
  Reflect.deleteProperty(Range.prototype, "getClientRects")
  document.body.replaceChildren()
})

describe("the marks a page handed over", () => {
  it("are drawn where the page wants them drawn, each with its meaning, which the page is told", async () => {
    pageMarks.set([drawnMark("a", ["p0", 6]), mark("b", ["p1", 0, 1])])
    expect(drawn()).toEqual([["page", "inexorable", null]])
    await settle()
    expect(drawn()).toEqual([["page", "inexorable", "(inexorable)"]])
    expect(loadMeaning).toHaveBeenCalledExactlyOnceWith(
      {
        text: "inexorable",
        paragraph: ARTICLE[0],
        sentence: { before: "The decline of arts coverage was ", after: "." },
      },
      expect.any(Function),
    )
    expect(onMeaning).toHaveBeenCalledExactlyOnceWith("a", { meaning: "(inexorable)" })
  })

  it("keeps what is the same, and changes, adds and removes the rest", async () => {
    pageMarks.set([drawnMark("a", ["p0", 6]), drawnMark("b", ["p0", 1]), drawnMark("c", ["p0", 3])])
    await settle()
    const [first, second] = controller.registry.all()
    loadMeaning.mockClear()

    pageMarks.set([
      drawnMark("d", ["p1", 1]),
      drawnMark("b", ["p0", 1]),
      drawnMark("a", ["p0", 6]),
      drawnMark("c", ["p0", 3, 4]),
    ])
    await settle()

    expect(controller.registry.get(first!.id)).toBe(first)
    expect(controller.registry.get(second!.id)).toBe(second)
    expect(loadMeaning.mock.calls.map(([{ text }]) => text)).toEqual(["critics", "arts coverage"])
    expect(drawn().slice(2)).toEqual([
      ["page", "critics", "(critics)"],
      ["page", "arts coverage", "(arts coverage)"],
    ])

    pageMarks.set([])
    expect(drawn()).toEqual([])
    expect(onTakenAway).not.toHaveBeenCalled()
  })

  it("leaves a selector that finds nothing, or isn't one, out of the rest", async () => {
    pageMarks.set([
      { id: "a", start: "[[", end: "[[", highlight: true },
      drawnMark("b", ["p9", 0]),
      drawnMark("c", ["p0", 6]),
    ])
    await settle()
    expect(drawn()).toEqual([["page", "inexorable", "(inexorable)"]])
  })

  it("tells the page of a highlight the reader took away, and does not bring it back", async () => {
    pageMarks.set([drawnMark("a", ["p0", 6])])
    await settle()
    layer.pressRemove(controller.registry.all()[0]!.id)
    expect(onTakenAway).toHaveBeenCalledExactlyOnceWith("a")

    // Sent before the page heard of it.
    pageMarks.set([drawnMark("a", ["p0", 6]), drawnMark("b", ["p0", 1])])
    await settle()
    expect(drawn()).toEqual([["page", "decline", "(decline)"]])
    expect(pageMarks.highlights().map(({ text }) => text)).toEqual(["decline"])
  })

  it("never takes the reader's own annotation away: a mark over it waits until it is gone", async () => {
    const own = annotateAsReader(word("p0", 6))
    controller.setGloss(own, "reader's")

    pageMarks.set([drawnMark("a", ["p0", 5, 6])])
    await settle()
    expect(drawn()).toEqual([["manual", "inexorable", "reader's"]])
    // The page lists the meaning all the same.
    expect(onMeaning).toHaveBeenCalledExactlyOnceWith("a", { meaning: "(was inexorable)" })

    layer.pressRemove(own)
    await settle()
    expect(drawn()).toEqual([["page", "was inexorable", "(was inexorable)"]])
    expect(onTakenAway).not.toHaveBeenCalled()
    expect(loadMeaning).toHaveBeenCalledOnce()
  })

  it("gives way to an annotation the reader makes over it, and asks for no meaning again", async () => {
    pageMarks.set([drawnMark("a", ["p0", 6])])
    await settle()
    const own = annotateAsReader(word("p0", 6))
    await settle()
    expect(drawn()).toEqual([["manual", "inexorable", null]])
    expect(onTakenAway).not.toHaveBeenCalled()

    controller.remove(own)
    await settle()
    expect(drawn()).toEqual([["page", "inexorable", "(inexorable)"]])
    expect(loadMeaning).toHaveBeenCalledOnce()
  })

  it("draws one of two marks that overlap, and the other once that is gone", async () => {
    const phrase = drawnMark("a", ["p0", 3, 4])
    const inside = drawnMark("b", ["p0", 4])
    pageMarks.set([phrase, inside])
    await settle()
    expect(drawn()).toEqual([["page", "arts coverage", "(arts coverage)"]])
    expect(onMeaning).toHaveBeenCalledWith("b", { meaning: "(coverage)" })

    pageMarks.set([inside])
    expect(drawn()).toEqual([["page", "coverage", "(coverage)"]])
  })

  it("draws a mark again once its text is back, as after a translation shown in its place", async () => {
    pageMarks.set([drawnMark("a", ["p0", 6])])
    await settle()
    document.body.innerHTML = "<p>译文</p>"
    await settle()
    expect(drawn()).toEqual([])

    renderArticle()
    await settle()
    expect(drawn()).toEqual([["page", "inexorable", "(inexorable)"]])
    expect(onTakenAway).not.toHaveBeenCalled()
    expect(loadMeaning).toHaveBeenCalledOnce()
  })
})

describe("the meanings", () => {
  it("are asked for once, however often the page sends its marks while one is on its way", async () => {
    let answer = (_meaning: LookedUpMeaning) => {}
    loadMeaning.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    pageMarks.set([drawnMark("a", ["p0", 6])])
    pageMarks.set([drawnMark("a", ["p0", 6]), mark("b", ["p0", 1])])
    pageMarks.set([drawnMark("a", ["p0", 6])])
    answer({ meaning: "挡不住的" })
    await settle()
    pageMarks.set([drawnMark("a", ["p0", 6]), mark("b", ["p0", 1])])

    expect(loadMeaning).toHaveBeenCalledOnce()
    expect(onMeaning).toHaveBeenCalledExactlyOnceWith("a", { meaning: "挡不住的" })
  })

  it("are not told to the page for a mark that went meanwhile, which is not wanted any more", async () => {
    let isWanted = () => true
    let answer = (_meaning: LookedUpMeaning) => {}
    loadMeaning.mockImplementation(async (_marked, wanted) => {
      isWanted = wanted
      return await new Promise((resolve) => (answer = resolve))
    })
    pageMarks.set([drawnMark("a", ["p0", 6])])
    expect(isWanted()).toBe(true)
    pageMarks.set([])
    expect(isWanted()).toBe(false)
    answer({ meaning: "挡不住的" })
    await settle()
    expect(onMeaning).not.toHaveBeenCalled()
  })

  it("that didn't come leave the line, are said to be missing, and come with a retry of only those", async () => {
    loadMeaning.mockImplementation(async ({ text }) => ({
      meaning: text === "decline" ? "下降" : null,
    }))
    pageMarks.set([drawnMark("a", ["p0", 6]), drawnMark("b", ["p0", 1])])
    await settle()
    expect(drawn()).toEqual([
      ["page", "inexorable", ""],
      ["page", "decline", "下降"],
    ])
    expect(onMeaning.mock.calls).toEqual([
      ["a", { meaning: null }],
      ["b", { meaning: "下降" }],
    ])

    loadMeaning.mockReset().mockResolvedValue({ meaning: "挡不住的" })
    onMeaning.mockReset()
    pageMarks.set([drawnMark("a", ["p0", 6]), drawnMark("b", ["p0", 1])])
    expect(loadMeaning).not.toHaveBeenCalled()

    pageMarks.retryMeanings()
    expect(drawn()[0]).toEqual(["page", "inexorable", null])
    await settle()
    expect(drawn()[0]).toEqual(["page", "inexorable", "挡不住的"])
    expect(onMeaning.mock.calls).toEqual([["a", { meaning: "挡不住的" }]])
  })
})

describe("the marks for Chat", () => {
  it("has them drawn or not, each text once, and none the reader annotated too", async () => {
    const own = annotateAsReader(word("p0", 1))
    controller.setGloss(own, "reader's")
    pageMarks.set([
      drawnMark("own", ["p0", 1]),
      mark("key", ["p0", 6]),
      drawnMark("word", ["p0", 6]),
      mark("undrawn", ["p1", 1]),
    ])
    await settle()

    expect(readPageHighlights(controller.registry).map(({ text }) => text)).toEqual(["decline"])
    expect(pageMarks.highlights()).toEqual([
      {
        id: "page:key",
        text: "inexorable",
        shown: "(inexorable)",
        sentence: "The decline of arts coverage was inexorable.",
      },
      { id: "page:undrawn", text: "critics", sentence: "Few critics wrote." },
    ])
  })

  it("gives a passage without the sentence around it, and a word its sentence, if only the word", () => {
    const [long, single] = ["p2", "p3"].map((at) => `[data-text="${at}"]`)
    document.body.insertAdjacentHTML(
      "beforeend",
      `<p lang="en"><span data-text="p2">Critics say <span>that arts coverage has been in decline</span> for years.</span></p>
       <p lang="en"><span data-text="p3"><span>inexorable</span></span></p>`,
    )
    pageMarks.set([
      // From its first word to its last: the full stop is no part of it.
      mark("sentence", ["p0", 0, 6]),
      mark("paragraph", ["p1", 0, 4]),
      { id: "both", start: word("p0", 5), end: word("p1", 2) },
      { id: "clause", start: `${long} span`, end: `${long} span` },
      { id: "single", start: `${single} span`, end: `${single} span` },
    ])
    expect(pageMarks.highlights()).toEqual([
      { id: "page:sentence", text: "The decline of arts coverage was inexorable", sentence: "" },
      { id: "page:paragraph", text: "Few critics wrote. Fewer read", sentence: "" },
      {
        id: "page:both",
        text: expect.stringMatching(/^was inexorable\..*wrote$/),
        sentence: expect.any(String),
      },
      { id: "page:clause", text: "that arts coverage has been in decline", sentence: "" },
      { id: "page:single", text: "inexorable", sentence: "inexorable" },
    ])
  })
})
