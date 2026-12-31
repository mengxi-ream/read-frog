// @vitest-environment jsdom

import type { BlockSpan } from "../word-at-point"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getBlockText } from "@/utils/annotate/text-offsets"
import { CONTENT_WRAPPER_CLASS } from "@/utils/constants/dom-labels"
import { startFingerPen } from "../finger-pen"

// jsdom lays nothing out: here every character of the page is 10px wide, all on one line, and a
// block's own text comes in document order.
const CHARACTER_PX = 10
const LINE = { top: 100, bottom: 120, height: 20 }

function getTextNodes(): Text[] {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) nodes.push(walker.currentNode as Text)
  return nodes
}

function getLeft(node: Node, offset: number): number {
  let characters = 0
  for (const text of getTextNodes()) {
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
  document.caretPositionFromPoint = ((x: number) => {
    let characters = Math.floor(x / CHARACTER_PX)
    for (const node of getTextNodes()) {
      if (characters < node.length) return { offsetNode: node, offset: characters }
      characters -= node.length
    }
    return null
  }) as typeof document.caretPositionFromPoint
  Range.prototype.getClientRects = function getClientRects(this: Range) {
    return toRects(
      getLeft(this.startContainer, this.startOffset),
      getLeft(this.endContainer, this.endOffset),
    )
  }
  marked.length = 0
  isAnnotated.mockReturnValue(false)
  stop = startFingerPen({
    isInOverlay: () => false,
    isAnnotated,
    onMark: ({ block, start, end }) => marked.push(getBlockText(block).slice(start, end)),
  })
})

afterEach(() => stop())

const at = (word: string) => (document.body.textContent.indexOf(word) + 1) * CHARACTER_PX

function touch(type: string, x: number, target: Element = document.querySelector("p")!) {
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
  const point = { clientX: x, clientY: 110 }
  Object.assign(event, { touches: type === "touchend" ? [] : [point] })
  target.dispatchEvent(event)
  return event
}

function hold(x: number) {
  touch("touchstart", x)
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
  document.querySelector("p")!.dispatchEvent(event)
  return event
}

/** A tap whose click the browser gave to `target`, which needn't be under the finger. */
function tap(x: number, target: Element) {
  touch("touchstart", x)
  touch("touchend", x)
  target.dispatchEvent(
    Object.assign(new MouseEvent("pointerup", { bubbles: true, clientX: x, clientY: 110 }), {
      pointerType: "touch",
    }),
  )
  const click = new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 1, clientY: 1 })
  target.dispatchEvent(click)
  return click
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
    Object.assign(second, { touches: [{}, {}] })
    document.body.dispatchEvent(second)
    touch("touchend", at("the"))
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
})
