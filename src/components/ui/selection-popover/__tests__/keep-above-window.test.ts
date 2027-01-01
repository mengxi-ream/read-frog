// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { keepAboveWindow } from "../keep-above-window"

const keyboard = vi.hoisted(() => ({ isUp: false }))
const seen = vi.hoisted(() => ({ left: 0, top: 0, right: 412, bottom: 780 }))
vi.mock("../use-selection-popover-layout", () => ({
  isKeyboardOverPage: () => keyboard.isUp,
  getSeenRect: () => seen,
}))

const SCREEN_HEIGHT = 780
const TEXT_BOTTOM = 700

/** An element as laid out: `zoom` is what CSS `zoom` makes of its own pixels on the screen. */
function box(height: number, zoom = 1): HTMLElement {
  const element = document.createElement("div")
  Object.defineProperties(element, {
    offsetHeight: { value: height },
    currentCSSZoom: { value: zoom },
  })
  element.getBoundingClientRect = () => new DOMRect(0, 0, 412, height * zoom)
  return element
}

describe("keepAboveWindow", () => {
  let onResize: () => void
  let stop: () => void
  let page: {
    scrollTop: number
    scrollBy: ReturnType<typeof vi.fn>
    scrollTo: ReturnType<typeof vi.fn>
  }

  beforeEach(() => {
    keyboard.isUp = false
    Object.assign(seen, { top: 0, bottom: SCREEN_HEIGHT })
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => {
      queueMicrotask(run)
      return 1
    })
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          onResize = callback
        }
        observe() {}
        disconnect() {
          onResize = () => {}
        }
      },
    )
    vi.stubGlobal("visualViewport", new EventTarget())
    vi.stubGlobal("innerHeight", SCREEN_HEIGHT)
    page = Object.assign(
      { scrollTop: 0, scrollHeight: 5000, clientHeight: SCREEN_HEIGHT },
      {
        scrollBy: vi.fn<(options: ScrollToOptions) => void>(({ top = 0, behavior }) => {
          if (behavior === "instant") page.scrollTop += top
        }),
        scrollTo: vi.fn<(options: ScrollToOptions) => void>(({ top = 0 }) => {
          page.scrollTop = top
        }),
      },
    )
    Object.defineProperty(document, "scrollingElement", { configurable: true, value: page })
  })

  afterEach(() => {
    stop()
    vi.unstubAllGlobals()
    Reflect.deleteProperty(document, "scrollingElement")
    for (const name of ["scrollHeight", "clientHeight", "scrollBy"]) {
      Reflect.deleteProperty(document.body, name)
    }
    document.documentElement.removeAttribute("style")
    document.body.removeAttribute("style")
    document.body.replaceChildren()
  })

  function open({
    zoom = 1,
    holdsBottomEdge = () => true,
    into = document.body,
  }: { zoom?: number; holdsBottomEdge?: () => boolean; into?: HTMLElement } = {}) {
    const text = {
      node: into.appendChild(document.createTextNode("winter")),
      measure: () => ({ top: TEXT_BOTTOM - 20, bottom: TEXT_BOTTOM }),
    }
    stop = keepAboveWindow(box(400, zoom), text, holdsBottomEdge)
    return text
  }

  async function grow() {
    onResize()
    await Promise.resolve()
  }

  it.each([
    [1, 336],
    [1.25, 436],
    [0.6, 176],
  ])(
    "brings the text over a window the page's zoom of %s draws larger or smaller",
    async (zoom, by) => {
      open({ zoom })
      await grow()
      expect(page.scrollBy).toHaveBeenCalledExactlyOnceWith({ top: by, behavior: "smooth" })
    },
  )

  it.each([
    ["over the window", { top: 300, bottom: 760 }, 356],
    ["no further than the top of the screen", { top: 500, bottom: 760 }, 172],
  ])("brings the text %s where the reader has zoomed in", async (_, part, by) => {
    Object.assign(seen, part)
    open()
    await grow()
    expect(page.scrollBy).toHaveBeenCalledExactlyOnceWith({ top: by, behavior: "smooth" })
  })

  it("scrolls a zoomed part of the page by that part's own pixels", async () => {
    const scroller = document.body.appendChild(box(300, 1.25))
    scroller.style.overflowY = "auto"
    Object.defineProperties(scroller, {
      scrollHeight: { value: 2000 },
      clientHeight: { value: 300 },
    })
    const scrollBy = vi.fn<(options?: ScrollToOptions | number) => void>()
    scroller.scrollBy = scrollBy
    open({ into: scroller })
    await grow()
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
      top: 336 / 1.25,
      behavior: "smooth",
    })
    expect(page.scrollBy).not.toHaveBeenCalled()
  })

  it("scrolls a part of the page only until the text is at its top, and the page for the rest", async () => {
    const scroller = document.body.appendChild(box(300))
    scroller.getBoundingClientRect = () => new DOMRect(0, 600, 412, 300)
    scroller.style.overflowY = "auto"
    Object.defineProperties(scroller, {
      scrollHeight: { value: 2000 },
      clientHeight: { value: 300 },
    })
    const scrollBy = vi.fn<(options?: ScrollToOptions | number) => void>()
    scroller.scrollBy = scrollBy
    open({ into: scroller })
    await grow()
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 72, behavior: "smooth" })
    expect(page.scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 336 - 72, behavior: "smooth" })
  })

  it.each([
    ["leaves the page behind something fixed to the screen", "fixed", false],
    ["scrolls the page for something sticky that still moves with it", "sticky", true],
  ])("%s", async (_, position, isMoving) => {
    const holder = document.body.appendChild(box(300))
    holder.style.position = position
    const text = open({ into: holder })
    text.measure = () => {
      const bottom = TEXT_BOTTOM - (isMoving ? page.scrollTop : 0)
      return { top: bottom - 20, bottom }
    }
    await grow()
    await grow()
    expect(page.scrollTop).toBe(0)
    const behaviors = page.scrollBy.mock.calls.map(([options]) => options.behavior)
    // In Edge a second trial would stop the first scroll.
    expect(behaviors).toEqual(isMoving ? ["instant", "smooth", "smooth"] : ["instant"])
  })

  it.each([
    ["scrolls a <body> that scrolls by itself", "auto", true],
    ["leaves to the page what <body> says for it", "", false],
  ])("%s", async (_, overflowOfHtml, isBodyScrolled) => {
    document.documentElement.style.overflow = overflowOfHtml
    document.body.style.overflowY = "auto"
    const scrollBy = vi.fn<(options?: ScrollToOptions | number) => void>()
    Object.defineProperties(document.body, {
      scrollHeight: { configurable: true, value: 2000 },
      clientHeight: { configurable: true, value: SCREEN_HEIGHT },
      scrollBy: { configurable: true, value: scrollBy },
    })
    open()
    await grow()
    expect(scrollBy).toHaveBeenCalledTimes(isBodyScrolled ? 1 : 0)
    expect(page.scrollBy).toHaveBeenCalledTimes(isBodyScrolled ? 0 : 1)
  })

  it("leaves the page alone once the window is dragged off the bottom", async () => {
    let isAtBottom = true
    open({ holdsBottomEdge: () => isAtBottom })
    isAtBottom = false
    await grow()
    expect(page.scrollBy).not.toHaveBeenCalled()
  })

  it.each(["touchmove", "wheel"])(
    "goes on through a %s in a list of the window's own, and stops at one in the page",
    async (type) => {
      // The list of languages is beside the window in the DOM, not in it.
      const list = document.body.appendChild(box(300))
      list.setAttribute(OVERLAY_HOST_ATTRIBUTE, "")
      const paragraph = document.body.appendChild(box(300))
      open()
      list.dispatchEvent(new Event(type, { bubbles: true }))
      await grow()
      expect(page.scrollBy).toHaveBeenCalledOnce()

      paragraph.dispatchEvent(new Event(type, { bubbles: true }))
      await grow()
      expect(page.scrollBy).toHaveBeenCalledOnce()
    },
  )

  it("waits for the keyboard to go", async () => {
    open()
    keyboard.isUp = true
    await grow()
    expect(page.scrollBy).not.toHaveBeenCalled()

    keyboard.isUp = false
    window.visualViewport!.dispatchEvent(new Event("resize"))
    await Promise.resolve()
    expect(page.scrollBy).toHaveBeenCalledOnce()
  })
})
