// @vitest-environment jsdom
import type { PreparedMangaPage } from "../render"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { IN_PAGE_PANEL_WIDTH_VAR } from "@/utils/in-page-panel"
import { MangaPageOverlay } from "../overlay"

const PREPARED: PreparedMangaPage = {
  width: 800,
  height: 1200,
  patches: [],
  texts: [],
  font: () => "",
  direction: "ltr",
}

// ------------------------------------------------------------------ a layout, which jsdom hasn't

/** Where things are in the window, and by how much what is in them is scaled, and mirrored. */
const places = new Map<Element, { rect: DOMRect; scale?: number; mirrored?: boolean }>()
/** How far the page's slide goes from one question to the next, as Safari answers them. */
let slideBy = 0
let slid = 0

function pageIn(wrappers: string[], style = "", holderSelector?: string) {
  let holder: HTMLElement = document.body
  for (const wrapperStyle of wrappers) {
    const wrapper = document.createElement("div")
    wrapper.setAttribute("style", wrapperStyle)
    holder.append(wrapper)
    holder = wrapper
  }
  const picture = document.createElement("img")
  picture.setAttribute("style", style)
  holder.append(picture)
  places.set(picture, { rect: new DOMRect(100, 50, 800, 1200) })
  return { picture, holder, overlay: new MangaPageOverlay(picture, () => false, holderSelector) }
}

const drawing = () => document.querySelector<HTMLElement>("read-frog-manga-page")
const bar = () => document.querySelector<HTMLElement>("read-frog-manga-bar")
const zIndexOf = (host: HTMLElement | null) => host?.style.getPropertyValue("--rf-manga-z")
const frameOf = (host: HTMLElement | null) =>
  host!.shadowRoot!.querySelector<HTMLElement>(".rf-frame")!

/** `left top width height`, as the element's style has them. */
function boxOf({ style }: HTMLElement) {
  return [style.left, style.top, style.width, style.height].map(Number.parseFloat)
}

/** Lets a test see into the layers' shadow trees. */
function openLayers() {
  const attach = Reflect.get<Element, "attachShadow">(Element.prototype, "attachShadow")
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
    return attach.call(this, { ...init, mode: "open" })
  })
}

beforeEach(() => {
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1280)
  slideBy = 0
  slid = 0
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    slid += slideBy
    const root = this.getRootNode()
    if (root instanceof ShadowRoot && root.host.isConnected) {
      const {
        rect,
        scale = 1,
        mirrored,
      } = places.get(root.host.parentElement!) ?? { rect: new DOMRect() }
      const aside = (this as HTMLElement).style.translate ? 100 : 0
      const [left, top, width, height] = this.matches(".rf-probe")
        ? [aside, aside, 100, 100]
        : boxOf(this as HTMLElement).map((value) => value || 0)
      const onSlide = root.host.parentElement !== document.body
      return new DOMRect(
        (mirrored ? rect.right - (left! + width!) * scale : rect.left + left! * scale) +
          (onSlide ? slid : 0),
        rect.top + top! * scale,
        width! * scale,
        height! * scale,
      )
    }
    const rect = places.get(this)?.rect
    return rect ? new DOMRect(rect.x + slid, rect.y, rect.width, rect.height) : new DOMRect()
  })
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
  document.elementsFromPoint = () => []
})

afterEach(() => {
  places.clear()
  document.body.replaceChildren()
  Reflect.deleteProperty(document, "elementsFromPoint")
  Reflect.deleteProperty(document, "fullscreenElement")
  document.documentElement.removeAttribute("style")
  vi.restoreAllMocks()
})

// A reader has its menus around its pages: over the page, they have to be over its translation.
describe("where a page's lettering and its bar go", () => {
  it("puts the lettering beside the picture and right above it, the bar above all of it", () => {
    const { overlay, holder } = pageIn(
      ["position: relative; z-index: 1000", ""],
      "position: relative; z-index: 3",
    )
    overlay.setResult(PREPARED)
    overlay.align()
    overlay.setBar("out")

    expect(drawing()?.parentElement).toBe(holder)
    expect(zIndexOf(drawing())).toBe("3")
    expect(bar()?.parentElement).toBe(document.body)
    expect(zIndexOf(bar())).toBe("1000")
    // As a plain z-index, the hosts' own `all: initial !important` would undo it.
    expect(bar()?.style.zIndex).toBe("")
  })

  it("puts the lettering in <body> where the picture would move for it", () => {
    const { overlay, holder, picture } = pageIn(["position: relative; z-index: 10"])
    Object.defineProperty(picture, "offsetTop", {
      get: () => (holder.querySelector("read-frog-manga-page") ? 60 : 50),
    })
    overlay.setResult(PREPARED)
    overlay.align()
    expect(drawing()?.parentElement).toBe(document.body)
    expect(zIndexOf(drawing())).toBe("10")
  })

  // Its reader counts what is beside the picture.
  it("puts the lettering in what the site's rule names, or in <body> with the page out of it", () => {
    const { overlay, picture } = pageIn(["color: red", ""], "", "[style*='red']")
    const named = document.body.firstElementChild!
    overlay.setResult(PREPARED)
    overlay.align()
    expect(drawing()?.parentElement).toBe(named)

    document.body.append(picture)
    overlay.align(true)
    expect(drawing()?.parentElement).toBe(document.body)
  })

  // One that is shown through a slot, say, which what is beside it is not.
  it("puts the lettering in <body> where it would not show beside the picture", () => {
    const { overlay, holder } = pageIn([""])
    places.set(holder, { rect: new DOMRect(), scale: 0 })
    overlay.setResult(PREPARED)
    overlay.align()
    expect(drawing()?.parentElement).toBe(document.body)
  })

  // To turn its pages from right to left, say: its row is mirrored, and each of them back.
  it("puts the lettering in <body> where it would show mirrored beside the picture", () => {
    openLayers()
    const { overlay, holder } = pageIn([""])
    places.set(holder, { rect: new DOMRect(0, 0, 1280, 1200), mirrored: true })
    overlay.setResult(PREPARED)
    overlay.align()
    expect(drawing()?.parentElement).toBe(document.body)
    expect(boxOf(frameOf(drawing()))).toEqual([100, 50, 800, 1200])
  })

  // A translation that comes as the reader turns to its page.
  it("has the lettering beside a picture on a slide that moves, and right over it", () => {
    openLayers()
    const { overlay, holder } = pageIn(["position: relative"])
    places.set(holder, { rect: new DOMRect(60, 50, 880, 1200) })
    slideBy = -20
    overlay.setResult(PREPARED)
    overlay.align()
    expect(drawing()?.parentElement).toBe(holder)
    expect(boxOf(frameOf(drawing()))).toEqual([40, 0, 800, 1200])
  })

  it("keeps the lettering in <body> once it was in the way of the site's rules", () => {
    const { overlay } = pageIn([""])
    overlay.setResult(PREPARED)
    overlay.align()
    expect(overlay.leavePicture()).toBe(true)
    overlay.align(true)
    expect(drawing()?.parentElement).toBe(document.body)
    expect(overlay.leavePicture()).toBe(false)
  })

  it("has the bar in the element in full screen, outside of which nothing shows", () => {
    const { overlay } = pageIn(["position: fixed; z-index: 1000", "position: relative; z-index: 2"])
    const reader = document.body.firstElementChild!
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: reader })
    overlay.setBar("out")
    expect(bar()?.parentElement).toBe(reader)
    expect(zIndexOf(bar())).toBe("2")
  })

  it("leaves nothing in the page once there is nothing to show", () => {
    const { overlay } = pageIn([""])
    overlay.setResult(PREPARED)
    overlay.align()
    overlay.setBar("waiting")
    // Far from the screen it would only take memory.
    overlay.setNear(false)
    expect(drawing()).toBeNull()
    overlay.setNear(true)
    overlay.align()
    expect(drawing()).not.toBeNull()
    overlay.setResult(null)
    overlay.setBar("none")
    expect([drawing(), bar()]).toEqual([null, null])
  })

  // The picture may be one the page can't read itself: the background gets it with the cookies.
  it("keeps what it draws from the page's scripts", () => {
    const { overlay } = pageIn([""])
    overlay.setResult(PREPARED)
    overlay.align()
    overlay.setBar("out")
    expect([drawing()!.shadowRoot, bar()!.shadowRoot]).toEqual([null, null])
  })
})

describe("how much of the page they take", () => {
  // Laid over the whole strip, they would make the site's page scroll.
  it("is no more than its pane shows", () => {
    openLayers()
    const { overlay, holder, picture } = pageIn(["overflow: auto"])
    places.set(holder, { rect: new DOMRect(0, 100, 800, 500) })
    places.set(picture, { rect: new DOMRect(0, -300, 800, 1200) })
    overlay.setResult(PREPARED)
    overlay.setBar("out")
    overlay.align()

    expect(boxOf(frameOf(bar()))).toEqual([0, 100, 800, 500])
    // From the pane's corner; the page itself goes on above and below what is shown.
    expect(boxOf(frameOf(drawing()))).toEqual([0, 0, 800, 500])
    expect(boxOf(drawing()!.shadowRoot!.querySelector(".rf-bands")!)).toEqual([0, -400, 800, 1200])
    // Below the pane's top. The window's own scroll would hold a sticky one at the wrong place.
    expect(overlay.barSlot.hasAttribute("data-followed")).toBe(true)
    expect(overlay.barSlot.style.top).toBe("0px")
  })

  // `overflow-x: clip` leaves the other axis as it is: a chapter goes on below such a box.
  it.each([
    ["overflow-x: clip", [100, -300, 600, 1200]],
    ["overflow-y: clip", [0, 100, 800, 500]],
  ])("is what the picture shows of itself in a box with %s", (style, shown) => {
    openLayers()
    const { overlay, holder, picture } = pageIn([style])
    places.set(holder, { rect: new DOMRect(100, 100, 600, 500) })
    places.set(picture, { rect: new DOMRect(0, -300, 800, 1200) })
    overlay.setBar("out")
    overlay.align()
    expect(boxOf(frameOf(bar()))).toEqual(shown)
  })

  // Where the browser has no side panel of its own, ours is in the page and over all of it: a
  // reader's fixed pages stay under it. The bar has to be left of it, and the pointer over it is
  // over no page.
  it("is no more than our side panel leaves of it, for the bar", () => {
    openLayers()
    const { overlay } = pageIn([""])
    overlay.setResult(PREPARED)
    overlay.setBar("out")
    document.documentElement.style.setProperty(IN_PAGE_PANEL_WIDTH_VAR, "480px")
    overlay.align()
    expect(boxOf(frameOf(bar()))).toEqual([100, 50, 700, 1200])
    expect(overlay.screenRect?.right).toBe(800)
    expect(boxOf(frameOf(drawing()))).toEqual([100, 50, 800, 1200])

    document.documentElement.style.setProperty(IN_PAGE_PANEL_WIDTH_VAR, "1200px")
    overlay.align()
    expect(frameOf(bar()).style.display).toBe("none")

    document.documentElement.style.removeProperty(IN_PAGE_PANEL_WIDTH_VAR)
    overlay.align()
    expect(boxOf(frameOf(bar()))).toEqual([100, 50, 800, 1200])
  })

  // The × of a bar past the window's edge would be out of reach where the site hides its overflow.
  it("is no more than the window shows of it, for the bar, however far the site is scrolled", () => {
    openLayers()
    const { overlay, picture } = pageIn([""])
    places.set(picture, { rect: new DOMRect(900, 50, 800, 1200) })
    overlay.setBar("out")
    overlay.align()
    expect(boxOf(frameOf(bar()))).toEqual([900, 50, 380, 1200])

    places.set(picture, { rect: new DOMRect(700, 50, 800, 1200) })
    places.set(document.body, { rect: new DOMRect(-200, 0, 2000, 3000) })
    expect(overlay.trail()).toBe(true)
    expect(boxOf(frameOf(bar()))).toEqual([900, 50, 580, 1200])
  })

  // The layout of a phone's page may be narrower than what it holds.
  it("is all of it past the layout's width, where a phone's reader pans to", () => {
    openLayers()
    const { overlay, picture } = pageIn([""])
    places.set(picture, { rect: new DOMRect(1300, 50, 800, 1200) })
    overlay.setBar("out")
    overlay.align()
    expect(frameOf(bar()).style.display).toBe("")
    expect(boxOf(frameOf(bar()))).toEqual([1300, 50, 800, 1200])
  })

  // Nothing puts a bar over its page there. Left where that was before the window got narrower,
  // it would make the site scroll sideways, and past its end.
  it("is nothing far from the screen", () => {
    openLayers()
    const { overlay } = pageIn([""])
    overlay.setBar("out")
    overlay.align()
    overlay.setNear(false)
    expect(frameOf(bar()).style.display).toBe("none")

    // What it says may still change, such as for a page the server is working on.
    overlay.setBar("none")
    overlay.setBar("waiting")
    expect(frameOf(bar()).style.display).toBe("none")

    overlay.setNear(true)
    overlay.align()
    expect(frameOf(bar()).style.display).toBe("")
  })

  it("follows the site's zoom", () => {
    openLayers()
    const { overlay, holder, picture } = pageIn([""])
    places.set(holder, { rect: new DOMRect(200, 0, 400, 600), scale: 0.5 })
    places.set(picture, { rect: new DOMRect(210, 20, 400, 600) })
    overlay.setResult(PREPARED)
    overlay.align()
    expect(boxOf(frameOf(drawing()))).toEqual([20, 40, 800, 1200])
  })
})

describe("what the site does with a page", () => {
  it("is done with its lettering too, where that is beside the picture that fades", () => {
    openLayers()
    const { overlay } = pageIn([""], "opacity: 0.4")
    overlay.setResult(PREPARED)
    overlay.align()
    expect(frameOf(drawing()).style.opacity).toBe("0.4")
  })

  it("hides the bar while a dialog lies over the page", () => {
    const { overlay } = pageIn([])
    const backdrop = document.createElement("div")
    backdrop.setAttribute("style", "position: fixed; background: rgba(0, 0, 0, 0.5)")
    document.body.append(backdrop)
    places.set(backdrop, { rect: new DOMRect(0, 0, 1280, 800) })
    overlay.setBar("out")
    document.elementsFromPoint = () => [backdrop]
    overlay.align()
    expect(overlay.barSlot.style.visibility).toBe("hidden")

    document.elementsFromPoint = () => []
    overlay.align()
    expect(overlay.barSlot.style.visibility).toBe("")
  })
})

describe("an overlay whose picture moves", () => {
  it("goes with it, and says when it is still", () => {
    const { overlay, picture } = pageIn([])
    overlay.setBar("out")
    expect(overlay.trail()).toBe(false)

    places.set(picture, { rect: new DOMRect(-300, 50, 800, 1200) })
    expect(overlay.trail()).toBe(true)
    expect(overlay.trail()).toBe(false)
  })

  it("stays put while the page scrolls both", () => {
    const { overlay, picture } = pageIn([])
    overlay.setBar("out")
    places.set(picture, { rect: new DOMRect(100, -450, 800, 1200) })
    places.set(document.body, { rect: new DOMRect(0, -500, 1000, 3000) })
    expect(overlay.trail()).toBe(false)
  })

  // A reader that stacks its pages turns them without moving any.
  it.each(["visibility: hidden", "opacity: 0"])("goes as soon as its picture is %s", (style) => {
    openLayers()
    const { overlay, picture } = pageIn([])
    overlay.setResult(PREPARED)
    overlay.setBar("out")
    overlay.align()

    picture.setAttribute("style", style)
    expect(overlay.trail()).toBe(true)
    expect([drawing(), bar()].map((host) => frameOf(host).style.display)).toEqual(["none", "none"])
    expect(overlay.trail()).toBe(false)

    picture.removeAttribute("style")
    expect(overlay.trail()).toBe(true)
    expect(frameOf(drawing()).style.display).toBe("")
  })

  it("goes as soon as another page lies over its picture", () => {
    openLayers()
    const { overlay } = pageIn([])
    overlay.setResult(PREPARED)
    overlay.setBar("out")
    overlay.align()

    overlay.setCovered(true)
    overlay.trail()
    expect([drawing(), bar()].map((host) => frameOf(host).style.display)).toEqual(["none", "none"])

    overlay.setCovered(false)
    overlay.trail()
    expect([drawing(), bar()].map((host) => frameOf(host).style.display)).toEqual(["", ""])
  })
})

// Readers turn the page on a press anywhere. The bar may be taken out of the page by it.
it("keeps a press that closes the bar from the site", () => {
  const { overlay } = pageIn([])
  overlay.setBar("out")
  const close = document.createElement("button")
  close.addEventListener("mouseup", () => overlay.setBar("none"))
  overlay.barSlot.append(close)
  const heard = vi.fn<() => void>()
  document.addEventListener("mouseup", heard)
  try {
    close.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, composed: true }))
  } finally {
    document.removeEventListener("mouseup", heard)
  }
  expect(bar()).toBeNull()
  expect(heard).not.toHaveBeenCalled()
})

// Firefox hands a page the nodes of a closed tree, and a click may start what the reader pays for.
it("does nothing on a click that a script makes", () => {
  const { overlay } = pageIn([])
  overlay.setBar("out")
  const start = document.createElement("button")
  const clicked = vi.fn<() => void>()
  start.addEventListener("click", clicked)
  overlay.barSlot.append(start)
  start.click()
  start.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
  start.click()
  expect(clicked).not.toHaveBeenCalled()
})
