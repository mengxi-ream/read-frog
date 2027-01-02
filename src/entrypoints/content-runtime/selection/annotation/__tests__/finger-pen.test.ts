// @vitest-environment jsdom

import type { BlockSpan } from "../word-at-point"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { ANNOTATION_HOST_ATTRIBUTE } from "@/utils/annotate/styles"
import { getBlockText } from "@/utils/annotate/text-offsets"
import {
  CONTENT_WRAPPER_CLASS,
  OVERLAY_HOST_ATTRIBUTE,
  REACT_SHADOW_HOST_CLASS,
} from "@/utils/constants/dom-labels"
import { startFingerPen } from "../finger-pen"

// jsdom lays nothing out: here every character of the page is 10px wide, all on one line, and a
// block's own text comes in document order.
const CHARACTER_PX = 10
const LINE = { top: 100, bottom: 120, height: 20 }

type CaretOptions = { shadowRoots?: ShadowRoot[] }

function getTextNodes(root: Node = document.body): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) nodes.push(walker.currentNode as Text)
  return nodes
}

function getLeft(node: Node, offset: number): number {
  let characters = 0
  const root = node.getRootNode()
  for (const text of getTextNodes(root === document ? document.body : root)) {
    if (text === node) return (characters + offset) * CHARACTER_PX
    characters += text.length
  }
  throw new Error("Not on the page")
}

function toRects(left: number, right: number) {
  return [{ ...LINE, left, right, width: right - left }] as unknown as DOMRectList
}

const marked: string[] = []
const isAnnotated = vi.fn<(span: BlockSpan) => boolean>()
let stop: () => void

beforeEach(() => {
  document.body.innerHTML = `<p><b>M</b>emory is the <a href="/wiki/Mind">mind</a> at work.</p><p class="${CONTENT_WRAPPER_CLASS}">Translated</p><button>Buy</button>`
  // A browser's caret goes to whichever side of a letter is nearer, and into no shadow root but
  // those it is given.
  document.caretPositionFromPoint = ((x: number, y: number, options?: CaretOptions) => {
    const top = document.elementFromPoint(x, y)
    if (top?.shadowRoot && !options?.shadowRoots?.includes(top.shadowRoot))
      return { offsetNode: top.parentNode, offset: 0 }
    let characters = Math.round(x / CHARACTER_PX)
    for (const node of getTextNodes(options?.shadowRoots?.[0])) {
      if (characters < node.length) return { offsetNode: node, offset: characters }
      characters -= node.length
    }
    return null
  }) as typeof document.caretPositionFromPoint
  document.elementFromPoint = () => null
  Range.prototype.getClientRects = function getClientRects(this: Range) {
    return toRects(
      getLeft(this.startContainer, this.startOffset),
      getLeft(this.endContainer, this.endOffset),
    )
  }
  marked.length = 0
  isAnnotated.mockReturnValue(false)
  stop = startFingerPen({
    isAnnotated,
    onMark: ({ block, start, end }) => marked.push(getBlockText(block).slice(start, end)),
  })
})

afterEach(() => stop())

const at = (word: string) => (document.body.textContent.indexOf(word) + 1) * CHARACTER_PX
/** On the right half of the word's last letter. */
const atEndOf = (word: string) =>
  (document.body.textContent.indexOf(word) + word.length - 0.2) * CHARACTER_PX

/** `detail` is 0 for a click that a script or a key makes. */
function click(target: Element, detail = 1) {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail })
  target.dispatchEvent(event)
  return event
}

/** Lifted long ago, and still in every list of Edge's: see `createFingersDown`. */
const LIFTED_BEFORE = { identifier: 1, clientX: 0, clientY: 0 }
let listedStill: (typeof LIFTED_BEFORE)[] = []

function touch(type: string, x: number, target: Element = document.querySelector("p")!) {
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
  const point = { identifier: 0, clientX: x, clientY: 110 }
  Object.assign(event, {
    changedTouches: [point],
    touches: type === "touchend" ? listedStill : [...listedStill, point],
  })
  target.dispatchEvent(event)
  return event
}

function hold(x: number, target: Element = document.querySelector("p")!) {
  touch("touchstart", x, target)
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true })
  target.dispatchEvent(event)
  return event
}

/** A tap whose click the browser gave to `target`, which needn't be under the finger. */
function tap(x: number, target: Element) {
  const point = { bubbles: true, composed: true, clientX: x, clientY: 110 }
  target.dispatchEvent(new MouseEvent("pointerdown", point))
  touch("touchstart", x, target)
  target.dispatchEvent(new MouseEvent("pointerup", point))
  touch("touchend", x, target)
  return click(target)
}

/** One of our own windows or buttons over the page. */
function addOurs(mark: "attribute" | "class", html: string): Element {
  const host = document.body.appendChild(document.createElement("read-frog"))
  if (mark === "attribute") host.setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
  else host.className = REACT_SHADOW_HOST_CLASS
  const root = host.attachShadow({ mode: "open" })
  root.innerHTML = html
  document.elementFromPoint = () => host
  root.elementFromPoint = () => root.firstElementChild
  return root.firstElementChild!
}

describe("startFingerPen", () => {
  it("marks from the word held to the one the finger lifts at, forwards or back", () => {
    const menu = hold(at("the"))
    expect(menu.defaultPrevented).toBe(true)
    expect(touch("touchmove", at("mind")).defaultPrevented).toBe(true)
    expect(touch("touchend", at("mind")).defaultPrevented).toBe(true)

    hold(at("mind"))
    touch("touchmove", at("is"))
    touch("touchend", at("is"))

    expect(marked).toEqual(["the mind", "is the mind"])
  })

  it("reads a word whole that is in more than one element", () => {
    hold(at("emory"))
    touch("touchend", at("emory"))
    expect(marked).toEqual(["Memory"])
  })

  it("takes the word whose last letter is under the finger, not the one after it", () => {
    const paragraph = document.querySelector("p")!
    tap(atEndOf("the"), paragraph)
    hold(atEndOf("is"))
    touch("touchmove", atEndOf("the"))
    touch("touchend", atEndOf("the"))

    paragraph.textContent = "日本語を勉強しています"
    tap(atEndOf("日本語"), paragraph)
    expect(marked).toEqual(["the", "is the", "日本語"])
  })

  it("marks the last word of a Chinese sentence, which Firefox says is none", () => {
    const text = "这家公司很大。"
    const segments = new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)
    const asInFirefox = vi.spyOn(Intl.Segmenter.prototype, "segment").mockReturnValue({
      containing: (index) => {
        const data = segments.containing(index)
        return data?.segment === "很大" ? { ...data, isWordLike: false } : data
      },
    } as Intl.Segments)
    onTestFinished(() => asInFirefox.mockRestore())
    const paragraph = document.createElement("p")
    paragraph.textContent = text
    document.body.prepend(paragraph)

    tap(at("很大"), paragraph)
    expect(marked).toEqual(["很大"])
  })

  it("keeps the last word of a line apart from the first of the next, after a <br>", () => {
    document.body.innerHTML = "<p>Down by the river<br>Thinking<br><br>我爱<br>好人</p>"
    const line = document.querySelector("p")!
    for (const word of ["river", "Thinking", "好人"]) tap(at(word), line)
    hold(at("river"), line)
    touch("touchmove", at("Thinking"), line)
    touch("touchend", 0, line)
    expect(marked).toEqual(["river", "Thinking", "好人", "riverThinking"])
  })

  it("marks a word in a shadow root of the page", () => {
    const host = document.createElement("article-text")
    host.attachShadow({ mode: "open" }).innerHTML = "<p>Told in a shadow.</p>"
    document.body.append(host)
    document.elementFromPoint = () => host
    host.shadowRoot!.elementFromPoint = () => host.shadowRoot!.querySelector("p")

    const paragraph = host.shadowRoot!.querySelector("p")!
    tap(CHARACTER_PX, paragraph)
    expect(marked).toEqual(["Told"])

    // The browser would take the finger for its own selection, and this never reaches the document.
    touch("touchstart", CHARACTER_PX, paragraph)
    const selectStart = new Event("selectstart", { bubbles: true, cancelable: true })
    paragraph.firstChild!.dispatchEvent(selectStart)
    expect(selectStart.defaultPrevented).toBe(true)
  })

  it("leaves a scroll alone: a finger that moves before the phone takes it for a hold", () => {
    touch("touchstart", at("the"))
    expect(touch("touchmove", at("mind")).defaultPrevented).toBe(false)
    touch("touchend", at("mind"))
    expect(marked).toEqual([])
  })

  it("draws nothing for a hold on our own translation, or once a second finger comes down", () => {
    expect(hold(at("Translated")).defaultPrevented).toBe(false)

    hold(at("the"))
    const second = new Event("touchstart", { bubbles: true })
    const changedTouches = [{ identifier: 1, clientX: at("mind"), clientY: 110 }]
    Object.assign(second, { changedTouches, touches: [{ identifier: 0 }, ...changedTouches] })
    document.body.dispatchEvent(second)
    touch("touchend", at("the"))
    expect(marked).toEqual([])
  })

  it("draws nothing for a hold on the meaning of an annotation, which is no word of the page", () => {
    const layer = document.body.appendChild(document.createElement("div"))
    layer.setAttribute(ANNOTATION_HOST_ATTRIBUTE, "")
    const root = layer.attachShadow({ mode: "open" })
    root.innerHTML = '<div class="g">bakery in French</div>'
    document.elementFromPoint = () => layer
    root.elementFromPoint = () => root.firstElementChild

    expect(hold(CHARACTER_PX, layer).defaultPrevented).toBe(false)
    touch("touchend", CHARACTER_PX, layer)
    expect(marked).toEqual([])
  })

  it("marks the word under the finger where the browser gave the tap to a link beside it", () => {
    const link = document.querySelector("a")!
    expect(tap(at("the"), link).defaultPrevented).toBe(true)
    expect(tap(at("mind"), link).defaultPrevented).toBe(true)
    expect(marked).toEqual(["the", "mind"])
  })

  it("stays on the page for a tap on a link that is annotated already", () => {
    isAnnotated.mockReturnValue(true)
    expect(tap(at("mind"), document.querySelector("a")!).defaultPrevented).toBe(true)
    expect(marked).toEqual([])
  })

  it("leaves the page's buttons to the page", () => {
    const button = document.querySelector("button")!
    button.getBoundingClientRect = () => ({ left: 0, right: 900, top: 0, bottom: 200 }) as DOMRect
    expect(tap(at("Buy"), button).defaultPrevented).toBe(false)
    expect(marked).toEqual([])
  })

  it("finds the link or button of a web component around the page's text", () => {
    const wrap = (html: string, text: string) => {
      const component = document.body.appendChild(document.createElement("page-control"))
      const root = component.attachShadow({ mode: "open" })
      root.innerHTML = html
      root.firstElementChild!.getBoundingClientRect = () =>
        ({ left: 0, right: 900, top: 0, bottom: 200 }) as DOMRect
      component.innerHTML = `<span>${text}</span>`
      return component.firstElementChild!
    }
    const label = wrap("<button><slot></slot></button>", "Subscribe")
    document.elementFromPoint = () => label
    expect(tap(at("Subscribe"), label).defaultPrevented).toBe(false)
    expect(hold(at("Subscribe"), label).defaultPrevented).toBe(false)
    expect(marked).toEqual([])

    const linked = wrap('<a href="/wiki/Harbour"><slot></slot></a>', "Harbour")
    isAnnotated.mockReturnValue(true)
    expect(tap(at("Harbour"), linked).defaultPrevented).toBe(true)
  })

  it("marks with what Edge has of a finger after a zoom: no pointer events, and one too many", () => {
    listedStill = [LIFTED_BEFORE]
    onTestFinished(() => void (listedStill = []))
    const paragraph = document.querySelector("p")!
    touch("touchstart", at("the"))
    touch("touchend", at("the"))
    expect(click(paragraph).defaultPrevented).toBe(true)

    hold(at("mind"))
    touch("touchmove", at("work"))
    touch("touchend", at("work"))
    expect(marked).toEqual(["the", "mind at work"])
  })

  it("leaves alone every click but the tap's own", () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<label><input type="checkbox"> Remember me</label><a id="next" href="#next">Next</a>`,
    )
    const label = document.querySelector("label")!
    label.getBoundingClientRect = () => ({ left: 0, right: 900, top: 0, bottom: 200 }) as DOMRect
    // The browser sends the label's click on to its checkbox, as a second one.
    expect(tap(at("Remember"), label).defaultPrevented).toBe(false)
    expect(click(document.querySelector("input")!).defaultPrevented).toBe(false)

    // Nothing pressed it: a script, or Enter in a form.
    tap(at("the"), document.querySelector("p")!)
    marked.length = 0
    expect(click(document.querySelector("#next")!, 0).defaultPrevented).toBe(false)
    expect(marked).toEqual([])
  })

  it("lets a hold select in the page's own editors, and nowhere else", () => {
    document.body.insertAdjacentHTML("beforeend", `<div contenteditable="true">Draft</div>`)
    const select = (element: Element) => {
      const event = new Event("selectstart", { bubbles: true, cancelable: true })
      element.firstChild!.dispatchEvent(event)
      return event
    }
    expect(select(document.querySelector("[contenteditable]")!).defaultPrevented).toBe(false)
    expect(select(document.querySelector("b")!).defaultPrevented).toBe(true)
  })

  it("leaves a tablet's mouse to select, and its click to the page", () => {
    const paragraph = document.querySelector("p")!
    const press = (pointerType: string) =>
      paragraph.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, clientX: at("the"), pointerType }),
      )
    const select = () => {
      const event = new Event("selectstart", { bubbles: true, cancelable: true })
      paragraph.lastChild!.dispatchEvent(event)
      return event.defaultPrevented
    }
    press("mouse")
    expect(select()).toBe(false)
    paragraph.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, clientX: at("work"), clientY: 110 }),
    )
    expect(click(paragraph).defaultPrevented).toBe(false)
    expect(marked).toEqual([])

    press("touch")
    expect(select()).toBe(true)
    tap(at("the"), paragraph)
    expect(marked).toEqual(["the"])
  })

  it.each([
    ["buttons over the page", "attribute", "<label>Keep on screen</label>"],
    ["subtitles", "class", "<p>Department</p>"],
  ] as const)("leaves our own %s alone", (_, mark, html) => {
    const ours = addOurs(mark, html)
    expect(tap(CHARACTER_PX, ours).defaultPrevented).toBe(false)
    expect(hold(CHARACTER_PX, ours).defaultPrevented).toBe(false)
    touch("touchend", CHARACTER_PX, ours)
    expect(marked).toEqual([])
  })

  it("marks the word tapped where the browser gave the tap to our button beside it", () => {
    const ours = addOurs("attribute", "<button>Exit annotation mode</button>")
    document.elementFromPoint = () => document.querySelector("p")
    expect(tap(at("the"), ours).defaultPrevented).toBe(true)
    expect(marked).toEqual(["the"])

    // No word is there, so the button was meant.
    expect(tap(CHARACTER_PX * 500, ours).defaultPrevented).toBe(false)
    expect(marked).toEqual(["the"])
  })

  it("leaves a tap to our button that moves from under the finger as it lifts", () => {
    const ours = addOurs("attribute", "<button>Frog</button>")
    ours.addEventListener("pointerup", () => {
      document.elementFromPoint = () => document.querySelector("p")
    })
    expect(tap(at("the"), ours).defaultPrevented).toBe(false)
    expect(marked).toEqual([])
  })

  it("marks the word held where the browser gave the finger to a button beside it", () => {
    const ours = addOurs("attribute", "<button>Toolkit</button>")
    document.elementFromPoint = () => document.querySelector("p")
    expect(hold(at("the"), ours).defaultPrevented).toBe(true)
    touch("touchmove", at("mind"), ours)
    // No click comes after it, which would open the button.
    expect(touch("touchend", at("mind"), ours).defaultPrevented).toBe(true)

    const theirs = document.querySelector("button")!
    hold(at("work"), theirs)
    touch("touchend", at("work"), theirs)
    expect(marked).toEqual(["the mind", "work"])
  })
})
