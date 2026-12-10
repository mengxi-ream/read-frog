// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { framePlacement, toTopViewport, visibleViewport } from "../viewport"

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }
}

/** Gives `element` the box it would have on screen. */
function place(element: Element, box: DOMRect, client?: { width: number; height: number }) {
  element.getBoundingClientRect = () => box
  if (client) {
    Object.defineProperty(element, "clientWidth", { value: client.width, configurable: true })
    Object.defineProperty(element, "clientHeight", { value: client.height, configurable: true })
  }
}

function setViewport(win: Window, width: number, height: number) {
  Object.defineProperty(win, "innerWidth", { value: width, configurable: true })
  Object.defineProperty(win, "innerHeight", { value: height, configurable: true })
}

/**
 * A chapter frame laid out as the ebook reader does: as wide as all its pages,
 * shown a page at a time through a box that clips the rest, in a shadow root.
 */
function readerFrame() {
  setViewport(window, 1000, 800)
  const host = document.createElement("div")
  document.body.append(host)
  const shadow = host.attachShadow({ mode: "closed" })
  const clip = document.createElement("div")
  clip.style.overflowX = "hidden"
  clip.style.overflowY = "hidden"
  shadow.append(clip)
  const iframe = document.createElement("iframe")
  clip.append(iframe)
  // The clipping box shows 600 × 700 px from (200, 50); the frame is three pages wide,
  // scrolled to its second page.
  place(clip, rect(200, 50, 600, 700), { width: 600, height: 700 })
  place(iframe, rect(-400, 50, 1800, 700))
  const child = iframe.contentWindow!
  setViewport(child, 1800, 700)
  return { child, iframe, clip }
}

afterEach(() => {
  document.body.replaceChildren()
  for (const element of [document.body, document.documentElement]) {
    element.removeAttribute("style")
    for (const key of ["getBoundingClientRect", "clientWidth", "clientHeight"]) {
      Reflect.deleteProperty(element, key)
    }
  }
})

/** Hides what overflows `element`, both ways. */
function hideOverflow(element: HTMLElement) {
  element.style.overflowX = "hidden"
  element.style.overflowY = "hidden"
}

describe("visibleViewport", () => {
  it("is the window's viewport in the top window", () => {
    setViewport(window, 1000, 800)
    expect(visibleViewport()).toEqual({ left: 0, top: 0, right: 1000, bottom: 800 })
    expect(toTopViewport({ x: 12, y: 34 })).toEqual({ x: 12, y: 34 })
    expect(framePlacement()).toBe("")
  })

  it("is what shows of a frame through the boxes around it, in the frame's own px", () => {
    const { child } = readerFrame()

    // The second page: frame x 600–1200, the part the clipping box shows.
    expect(visibleViewport(child)).toEqual({ left: 600, top: 0, right: 1200, bottom: 700 })
    expect(toTopViewport({ x: 650, y: 20 }, child)).toEqual({ x: 250, y: 70 })
  })

  it("moves with the frame as a page is turned, and is none once the frame is out of sight", () => {
    const { child, iframe } = readerFrame()
    const before = framePlacement(child)

    place(iframe, rect(-1000, 50, 1800, 700))
    expect(framePlacement(child)).not.toBe(before)
    expect(visibleViewport(child)).toEqual({ left: 1200, top: 0, right: 1800, bottom: 700 })

    place(iframe, rect(1200, 50, 1800, 700))
    expect(visibleViewport(child)).toBeNull()
  })

  // The reader's frame document, as readfrog.app serves it: overflow hidden on
  // a body as tall as its scripts, and the book in a fixed box over it all.
  it("is not clipped by a body whose overflow is the viewport's", () => {
    hideOverflow(document.body)
    place(document.body, rect(0, 0, 1000, 0), { width: 1000, height: 0 })
    const { child } = readerFrame()

    expect(visibleViewport(child)).toEqual({ left: 600, top: 0, right: 1200, bottom: 700 })
  })

  it("is clipped by a body that keeps its own overflow, the root hiding the viewport's", () => {
    hideOverflow(document.documentElement)
    hideOverflow(document.body)
    place(document.body, rect(0, 0, 1000, 400), { width: 1000, height: 400 })
    const { child } = readerFrame()

    // The clipping box's page, down to the body's bottom at y 400 (frame y 350).
    expect(visibleViewport(child)).toEqual({ left: 600, top: 0, right: 1200, bottom: 350 })
  })
})
