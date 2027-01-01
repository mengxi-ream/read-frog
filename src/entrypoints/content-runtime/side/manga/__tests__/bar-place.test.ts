// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { placeForBar } from "../bar-place"

const SIZE = { width: 160, height: 32 }
const WINDOW = { top: 0, left: 0, width: 1024, height: 768 }

let page: HTMLImageElement
/** What the site has over the page, the topmost first. */
let over: HTMLElement[]

/** Something of the site's at `left top width height`. */
function lay(rect: [number, number, number, number], style = "", tag = "div") {
  const element = document.createElement(tag)
  element.setAttribute("style", style)
  element.getBoundingClientRect = () => new DOMRect(...rect)
  document.body.append(element)
  over.push(element)
  return element
}

function holds(element: Element, x: number, y: number) {
  const { left, top, right, bottom } = element.getBoundingClientRect()
  return x >= left && x < right && y >= top && y < bottom
}

const place = (seen = WINDOW, zIndex = "auto", isLayer = (_over: Element) => false) =>
  placeForBar(page, seen, SIZE, zIndex, document.body, isLayer)

beforeEach(() => {
  over = []
  page = document.createElement("img")
  document.body.append(page)
  // jsdom has no layout to hit.
  document.elementsFromPoint = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("not finite")
    return [...over.filter((element) => holds(element, x, y)), page, document.body]
  }
})

afterEach(() => {
  document.head.replaceChildren()
  document.body.replaceChildren()
  Reflect.deleteProperty(document, "elementsFromPoint")
})

it("is at the page's top where nothing is over it", () => {
  expect(place()).toEqual({ top: 8, zIndex: "auto", covered: false })
})

// Shōnen Jump+'s header is see-through until the pointer comes to it, and takes every click.
it("goes below a header, also one that can't be seen yet", () => {
  lay([0, 0, 1024, 60], "position: absolute; z-index: 200; opacity: 0")
  expect(place()).toEqual({ top: 60, zIndex: "auto", covered: false })
})

it("goes below one thing after the other", () => {
  lay([0, 0, 1024, 60])
  // A button of the reader's, right below its header.
  lay([950, 70, 48, 48])
  expect(place().top).toBe(118)
})

it("stays at the top beside a thing that isn't in its way", () => {
  lay([0, 0, 200, 60])
  expect(place().top).toBe(8)
})

it("keeps to the part of the page that shows", () => {
  lay([0, 0, 1024, 60])
  expect(place({ top: 60, left: 0, width: 1024, height: 700 }).top).toBe(8)
})

// Comic Walker lays one over every page, others one over each half, to turn pages with.
it("goes above a see-through layer over the whole page", () => {
  lay([0, 0, 512, 768], "position: absolute; z-index: 30")
  lay([512, 0, 512, 768], "position: absolute; z-index: 30")
  expect(place(WINDOW, "5")).toEqual({ top: 8, zIndex: "30", covered: false })
})

it.each([
  ["a dialog's backdrop", "background-color: rgba(0, 0, 0, 0.5)", "div", true],
  ["a menu", "background-color: rgb(255, 255, 255)", "div", true],
  ["another page laid over this one", "", "img", true],
  ["a picture of one pixel, against copying", "", "img", false],
  ["a menu that isn't out", "background-color: rgb(255, 255, 255); opacity: 0", "div", false],
])("%s", (name, style, tag, covered) => {
  const layer = lay([0, 0, 1024, 768], style, tag)
  const width = name.startsWith("another") ? 800 : 1
  if (tag === "img") Object.defineProperty(layer, "naturalWidth", { value: width })
  expect(place().covered).toBe(covered)
})

// The browser gives the link for every point of the layer, and its box is a line of text.
it.each([
  ["a link stretched over the card", false],
  ["the card itself", true],
])("goes above a layer drawn by %s", (_name, isHolder) => {
  const drawing = document.createElement(isHolder ? "div" : "a")
  drawing.className = "drawing"
  drawing.getBoundingClientRect = () =>
    isHolder ? new DOMRect(0, 0, 1024, 900) : new DOMRect(10, 780, 200, 20)
  if (isHolder) drawing.append(page)
  document.body.append(drawing)
  document.elementsFromPoint = () => [drawing, page, document.body]
  const layer = `content: ""; position: absolute; z-index: 1`
  document.head.innerHTML = `<style>.drawing::after { ${layer} }</style>`
  expect(place()).toEqual({ top: 8, zIndex: "1", covered: false })
})

/** Puts the page into an open shadow tree, `html` being all of that with an `<img>` for the page. */
function pageInShadow(html: string) {
  const host = document.createElement("div")
  document.body.append(host)
  const root = host.attachShadow({ mode: "open" })
  root.innerHTML = html
  page = root.querySelector("img")!
  const parts = [...root.querySelectorAll<HTMLElement>("*")].reverse()
  for (const element of [host, ...parts]) {
    element.getBoundingClientRect = () => new DOMRect(0, 0, 1024, 768)
  }
  // Each tree tells only of its own.
  document.elementsFromPoint = () => [host, document.body]
  root.elementsFromPoint = () => [...parts, host, document.body]
  return host
}

describe("a page in a shadow tree", () => {
  it("isn't under what holds that", () => {
    const wrapper = `<div style="background-color: rgb(255, 255, 255)"><img></div>`
    const host = pageInShadow(wrapper)
    host.style.backgroundColor = "rgb(240, 240, 240)"
    document.body.style.backgroundColor = "rgb(255, 255, 255)"
    expect(place()).toEqual({ top: 8, zIndex: "auto", covered: false })
    document.body.removeAttribute("style")
  })

  it("isn't under what its slot is in either, where it lets the pointer through", () => {
    const host = pageInShadow("<img>")
    const root = host.shadowRoot!
    host.append(page)
    root.innerHTML = `<div style="background-color: rgb(255, 255, 255)"><slot></slot></div>`
    const card = root.querySelector("div")!
    card.getBoundingClientRect = () => new DOMRect(0, 0, 1024, 768)
    root.elementsFromPoint = () => [card, host, document.body]
    expect(place().covered).toBe(false)
  })

  it("is under what lies over it in there", () => {
    const menu = `<div style="background-color: rgb(255, 255, 255)"></div>`
    pageInShadow(`<div><img>${menu}</div>`)
    expect(place().covered).toBe(true)
  })
})

it("isn't hidden by what is behind a page that lets the pointer through", () => {
  const frame = document.createElement("div")
  frame.className = "frame"
  frame.append(page)
  const blurred = document.createElement("img")
  Object.defineProperty(blurred, "naturalWidth", { value: 800 })
  document.body.append(blurred, frame)
  for (const element of [frame, blurred]) {
    element.getBoundingClientRect = () => new DOMRect(0, 0, 1024, 768)
  }
  document.head.innerHTML = `<style>.frame::before { content: ""; position: absolute }</style>`
  document.elementsFromPoint = () => [frame, blurred, document.body]
  expect(place().covered).toBe(false)
})

it.each([
  ["isn't hidden by a button below it that reaches further than it looks", "absolute", false],
  ["is hidden by the backdrop of a menu that is elsewhere", "fixed", true],
])("%s", (_name, position, covered) => {
  const button = lay([800, 300, 40, 40], "background-color: rgb(255, 255, 255)")
  button.className = "button"
  document.head.innerHTML = `<style>.button::after { content: ""; position: ${position};
    background-color: ${covered ? "rgba(0, 0, 0, 0.5)" : "transparent"} }</style>`
  document.elementsFromPoint = () => [button, page, document.body]
  expect(place().covered).toBe(covered)
})

it("goes above a shade known to let the picture through", () => {
  const shade = lay([0, 0, 1024, 768], "position: absolute; background-color: rgba(0, 0, 0, 0.4)")
  expect(place().covered).toBe(true)
  expect(place(WINDOW, "auto", (layer) => layer === shade).covered).toBe(false)
})

// Some readers lay one over each page, of its size, against copying.
it("goes above a picture known to have nothing in it", () => {
  const layer = lay([0, 0, 1024, 768], "position: absolute; z-index: 3", "img")
  Object.defineProperty(layer, "naturalWidth", { value: 800 })
  expect(place(WINDOW, "2", (picture) => picture === layer)).toEqual({
    top: 8,
    zIndex: "3",
    covered: false,
  })
})

it("isn't in its own way, nor are the extension's other things", () => {
  lay([0, 0, 1024, 60]).setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
  expect(place().top).toBe(8)
})

it("takes a page of which only a sliver shows", () => {
  expect(place({ top: 0, left: 1020, width: 4, height: 768 }).top).toBe(8)
})

it("gives up where the site has something everywhere", () => {
  for (let top = 0; top < 768; top += 40) lay([0, top, 1024, 40])
  expect(place()).toEqual({ top: 8, zIndex: "auto", covered: false })
})
