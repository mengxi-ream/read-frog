// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest"
import { keepScrollInPanel } from "../keep-scroll"

const at = (...points: Array<[x: number, y: number]>) =>
  points.map(([clientX, clientY]) => ({ clientX, clientY }))

/** Whether the browser is left to move something as a finger goes from one point to another. */
function lets(target: Element, from: [number, number], ...to: Array<[number, number]>): boolean {
  const touch = (type: string, touches: object[]) =>
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches })
  target.dispatchEvent(touch("touchstart", at(from)))
  return target.dispatchEvent(touch("touchmove", at(...to)))
}

/** jsdom lays nothing out. */
function sized(element: HTMLElement, sizes: Partial<Record<string, number>>) {
  for (const [name, value] of Object.entries(sizes)) Object.defineProperty(element, name, { value })
}

describe("a finger on a phone's panel, with the page behind it", () => {
  beforeAll(() => {
    keepScrollInPanel()
    document.body.innerHTML = `
      <div id="talk" style="overflow-y: auto"><p>An answer</p></div>
      <div id="new" style="overflow-y: auto"><h2>What are you reading?</h2></div>
      <textarea style="overflow: visible"></textarea>
      <nav>Chat</nav>`
    sized(document.querySelector("#talk")!, { scrollHeight: 900, clientHeight: 500 })
    sized(document.querySelector("#new")!, { scrollHeight: 500, clientHeight: 500 })
    sized(document.querySelector("textarea")!, { scrollHeight: 700, clientHeight: 160 })
  })
  const find = (selector: string) => document.querySelector(selector)!

  it("scrolls what has more to show, and nothing else", () => {
    expect(lets(find("#talk p"), [200, 400], [203, 380])).toBe(true)
    expect(lets(find("#talk p"), [200, 400], [180, 402])).toBe(false)
    expect(lets(find("#new h2"), [200, 400], [200, 380])).toBe(false)
    expect(lets(find("nav"), [200, 40], [200, 60])).toBe(false)
  })

  // Firefox says `visible` of any.
  it("scrolls a text box with more text than room", () => {
    expect(lets(find("textarea"), [200, 400], [203, 380])).toBe(true)
  })

  it("doesn't zoom the page with two", () => {
    expect(lets(find("#talk p"), [200, 400], [200, 390], [260, 300])).toBe(false)
  })
})
