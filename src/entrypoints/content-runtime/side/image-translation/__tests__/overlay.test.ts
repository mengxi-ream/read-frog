// @vitest-environment jsdom
import type { PreparedPicture } from "../render"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ImageOverlay } from "../overlay"

const REDRAWN = { kind: "advanced", width: 400, height: 300 } as PreparedPicture
const PICTURE = [100, 50, 400, 300] as const

/** Where things are in the window, which jsdom doesn't lay out. */
let places: Map<Element, DOMRect>

/** Shows the picture of a card that holds `html`, translated. */
function translateIn(html: string) {
  document.body.innerHTML = `<div id="card" style="position: relative">${html}</div>`
  const image = document.querySelector("img")!
  places.set(image, new DOMRect(...PICTURE))
  for (const thing of document.querySelectorAll(".over")) {
    places.set(thing, new DOMRect(120, 60, 80, 30))
  }
  const overlay = new ImageOverlay(image)
  overlay.setResult(REDRAWN)
  overlay.align(true)
  return overlay
}

const drawing = () => document.querySelector("read-frog-manga-page")!
const before = (selector: string) => drawing().nextElementSibling?.matches(selector)

/** jsdom has no transitions: what one of an element's ends at, if it has one. */
let fadeOf: (element: Element) => Keyframe | null

class FakeTransition {
  constructor(readonly effect: { getKeyframes: () => Keyframe[] }) {}
}

beforeEach(() => {
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1280)
  places = new Map()
  fadeOf = () => null
  vi.stubGlobal("CSSTransition", FakeTransition)
  Element.prototype.getAnimations = function (this: Element) {
    const end = fadeOf(this)
    const transition = end && new FakeTransition({ getKeyframes: () => [{}, end] })
    return transition ? [transition as unknown as Animation] : []
  }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    // The square that tells whether a layer is the right way round.
    const aside = this.matches(".rf-probe") && (this as HTMLElement).style.translate ? 100 : 0
    return places.get(this) ?? new DOMRect(aside, aside, 100, 100)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(Element.prototype, "getAnimations")
  document.head.replaceChildren()
  document.body.replaceChildren()
  Reflect.deleteProperty(document, "elementsFromPoint")
})

// What has no z-index is painted in the page's order.
describe("the drawing leaves in sight what the site has over the picture", () => {
  it.each([
    ["after it", `<img><p class="over" style="position: absolute"></p>`],
    [
      "after its <picture>",
      `<picture><img></picture><p class="over" style="position: absolute"></p>`,
    ],
    ["before it", `<p class="over" style="position: absolute"></p><img>`],
    ["before its link", `<p class="over" style="position: absolute"></p><a><img></a>`],
  ])("%s", (_name, html) => {
    translateIn(html)
    expect(before(".over")).toBe(true)
  })

  it("but not what the picture itself lies over", () => {
    translateIn(`<p class="over" style="position: absolute"></p><img style="position: absolute">`)
    expect(drawing().previousElementSibling?.localName).toBe("img")
  })
})

it("moves nothing of a site whose rules go by what comes after the picture", () => {
  // `img + .caption { top: 20px }`
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: Element) {
    return this.matches("img + .caption") ? 20 : 0
  })
  translateIn(`<img><p class="over caption" style="position: absolute"></p>`)
  expect(document.querySelector(".caption")!.matches("img + .caption")).toBe(true)
  expect(before("img")).toBe(true)
})

it("goes by a caption's look too, and lets what the pointer brings out come out", () => {
  const caption = `<p class="over caption" style="position: absolute"></p>`
  for (const rule of ["img + .caption { color: red }", ".caption { opacity: 0 }"]) {
    document.head.innerHTML = `<style>${rule}</style>`
    translateIn(`<img>${caption}`)
    expect(document.querySelector(".caption")!.matches("img + .caption")).toBe(true)
  }
})

// As a fade begins, a computed style still is the one from before that.
it.each([
  ["with the pointer still on the picture", "1"],
  ["as the pointer leaves", "0"],
])("goes by what a caption the pointer brought out fades to, %s", (_name, opacity) => {
  const isOut = (element: Element) => element.matches("img + .caption")
  fadeOf = (element) =>
    element.matches(".caption") ? { opacity: isOut(element) ? opacity : "0" } : null
  translateIn(`<img><p class="over caption" style="position: absolute"></p>`)
  expect(isOut(document.querySelector(".caption")!)).toBe(true)
})

it("stays out of an editor's text, which takes out what it didn't put there", () => {
  // jsdom doesn't work it out; a browser does.
  Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest("[contenteditable]") !== null
    },
  })
  const overlay = translateIn(`<div contenteditable>Words <img> and more</div>`)
  expect(drawing().parentElement).toBe(document.body)
  overlay.trail()
  overlay.align(true)
  expect(document.querySelector("[contenteditable]")!.childElementCount).toBe(1)
  Reflect.deleteProperty(HTMLElement.prototype, "isContentEditable")
})

it("is drawn for a <picture> that is in nothing but a shadow root", () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = host.attachShadow({ mode: "open" })
  root.innerHTML = `<picture><img></picture> and more`
  const image = root.querySelector("img")!
  places.set(image, new DOMRect(...PICTURE))
  const overlay = new ImageOverlay(image)
  overlay.setResult(REDRAWN)
  overlay.align(true)
  expect(drawing().parentElement).toBe(document.body)
})

// As react-native-web draws every picture, in X's old web app too.
describe("a picture that is the background of what is under its see-through <img>", () => {
  const ADDRESS = "https://site.example/a.png"
  const html = (size: string) => `<div style='background-image: url("${ADDRESS}");
    background-size: ${size}; background-position: center'></div>
    <img src="${ADDRESS}" style="position: absolute; opacity: 0">`

  it.each([
    ["cover", { width: 600, height: 300 }],
    ["contain", { width: 400, height: 200 }],
    ["100% 100%", { width: 400, height: 300 }],
  ])("has the drawing seen over it, as `%s` fits it in", (size, drawn) => {
    const overlay = translateIn(html(size))
    Object.defineProperties(overlay.image, {
      naturalWidth: { value: 1200 },
      naturalHeight: { value: 600 },
    })
    overlay.align(true)
    expect(overlay.screenRect).not.toBeNull()
    expect(overlay["drawing"].frame.style.opacity).toBe("1")
    expect(overlay["pageSize"]).toMatchObject(drawn)
  })

  it("has none once the site hides that too", () => {
    const overlay = translateIn(html("cover"))
    overlay.image.parentElement!.querySelector("div")!.style.opacity = "0"
    overlay.trail()
    expect(overlay.screenRect).toBeNull()
  })
})

describe("a picture that is a layer under the pointer", () => {
  const isAfterPicture = ({ image }: ImageOverlay) =>
    !!(image.compareDocumentPosition(drawing()) & Node.DOCUMENT_POSITION_FOLLOWING)

  it.each([
    ["before the pointer is on it", ""],
    ["with the pointer on it", "opacity: 0.9"],
  ])("has the drawing over it, and its badge in sight after, translated %s", (_name, style) => {
    const badge = `<p class="over" style="position: absolute"></p>`
    const overlay = translateIn(`${badge}<div class="media" style="${style}"><img></div>`)
    const media = document.querySelector<HTMLElement>(".media")!
    for (let times = 0; times < 2; times++) {
      media.style.opacity = ""
      overlay.trail()
      expect(before(".over")).toBe(true)
      media.style.opacity = "0.9"
      expect(overlay.trail()).toBe(true)
      expect(isAfterPicture(overlay)).toBe(true)
    }
  })

  it("keeps the drawing where it is where that does for both", () => {
    const overlay = translateIn(`<img><p class="over caption" style="position: absolute"></p>`)
    const removed = vi.spyOn(drawing(), "remove")
    for (const filter of ["brightness(0.9)", ""]) {
      overlay.image.style.filter = filter
      expect(overlay.trail()).toBe(true)
      expect(isAfterPicture(overlay)).toBe(true)
    }
    expect(removed).not.toHaveBeenCalled()
  })
})

describe("the bar", () => {
  const slotOf = (overlay: ImageOverlay) => overlay.barSlot.style
  const frameOf = (overlay: ImageOverlay) => overlay.barSlot.parentElement!
  const layOver = (top: Element) => {
    document.elementsFromPoint = () => [top, document.querySelector("img")!, document.body]
  }

  it("is hidden with a picture that another one lies over, and seen through a shade", () => {
    const overlay = translateIn(`<img><img class="top" style="position: absolute">`)
    const top = document.querySelector(".top")!
    Object.defineProperty(top, "naturalWidth", { value: 800 })
    places.set(top, new DOMRect(...PICTURE))
    places.set(frameOf(overlay), new DOMRect(...PICTURE))
    layOver(top)
    overlay.setBar("out")
    expect(slotOf(overlay).visibility).toBe("hidden")

    const shade = document.createElement("div")
    shade.style.backgroundColor = "rgba(0, 0, 0, 0.4)"
    places.set(shade, new DOMRect(...PICTURE))
    top.replaceWith(shade)
    layOver(shade)
    overlay.align(true)
    expect(slotOf(overlay).visibility).toBe("")
  })

  /** In a pane, both where they are once something scrolled, and `shown` of the picture in it. */
  function scrollTo(overlay: ImageOverlay, pane: DOMRect, picture: DOMRect, shown: DOMRect) {
    const card = document.querySelector<HTMLElement>("#card")!
    card.style.overflow = "hidden"
    places.set(card, pane)
    places.set(overlay.image, picture)
    places.set(frameOf(overlay), shown)
    document.elementsFromPoint = () => [overlay.image, document.body]
    overlay.setBar("out")
    overlay.align(true)
  }

  it("leaves the window with its picture, where the page scrolls a card that cuts it off", () => {
    const overlay = translateIn("<img>")
    const above = new DOMRect(100, -1200, 400, 300)
    scrollTo(overlay, above, above, above)
    expect(Number.parseFloat(slotOf(overlay).top)).toBeLessThan(300)
  })

  it("doesn't hang out of a pane that shows the last of its picture", () => {
    const overlay = translateIn("<img>")
    const shown = new DOMRect(100, 180, 400, 20)
    scrollTo(overlay, new DOMRect(0, 0, 600, 200), new DOMRect(100, 180, 400, 300), shown)
    expect(frameOf(overlay).style.height).toBe("20px")
    expect(frameOf(overlay).hasAttribute("data-low")).toBe(false)
  })

  it("isn't cut off with a picture that is too low for all its lines", () => {
    const overlay = translateIn("<img>")
    places.set(overlay.image, new DOMRect(0, 0, 340, 84))
    const bar = document.createElement("div")
    overlay.barSlot.append(bar)
    for (const [height, isLow] of [
      [28, false],
      [82, true],
    ] as const) {
      Object.defineProperty(bar, "clientHeight", { value: height, configurable: true })
      overlay.align()
      expect(frameOf(overlay).hasAttribute("data-low")).toBe(isLow)
    }
  })

  it("has the pointer only while it can be seen", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000)
    const overlay = translateIn("<img>")
    const bar = document.createElement("div")
    overlay.barSlot.append(bar)
    places.set(bar, new DOMRect(40, 60, 200, 30))
    places.set(frameOf(overlay), new DOMRect(...PICTURE))
    document.elementsFromPoint = () => [overlay.image, document.body]
    const beside = { x: 50, y: 70 }
    overlay.setBar("out")
    expect(overlay.holds(beside)).toBe(true)
    overlay.setBar("waiting")
    expect(overlay.holds(beside)).toBe(true)
    now.mockReturnValue(1400)
    expect(overlay.holds(beside)).toBe(false)
    expect(overlay.holds({ x: 150, y: 70 })).toBe(true)
  })
})

describe("is in view", () => {
  const [left, top, width, height] = PICTURE
  const PANE = [0, 0, 600, 600] as const

  /** A picture in a card of `pane` that shows `shown` of it. */
  function showIn(pane: DOMRect, shown: DOMRect) {
    const overlay = translateIn("<img>")
    const card = document.querySelector<HTMLElement>("#card")!
    card.style.overflow = "hidden"
    places.set(card, pane)
    places.set(overlay.barSlot.parentElement!, shown)
    document.elementsFromPoint = () => [overlay.image, document.body]
    overlay.setBar("out")
    overlay.align(true)
    return overlay
  }

  it.each([
    ["not with a strip of it left in a scroll pane", PANE, [left, top, width, 30], false],
    ["not with a strip of it in a slider", PANE, [left, top, 40, height], false],
    ["with half of it left", PANE, [left, top, width, 150], true],
    // As much as there ever is to see of it.
    ["in a card that crops it", [left, top, width, 100], [left, top, width, 100], true],
  ] as const)("%s", (_name, pane, shown, isInView) => {
    expect(showIn(new DOMRect(...pane), new DOMRect(...shown)).isInView).toBe(isInView)
  })

  it("in a box that is much wider than the picture drawn in it", () => {
    const overlay = translateIn(`<img style="object-fit: contain">`)
    Object.defineProperties(overlay.image, {
      naturalWidth: { value: 400 },
      naturalHeight: { value: 300 },
    })
    places.set(overlay.image, new DOMRect(0, 0, 1200, 300))
    places.set(overlay.barSlot.parentElement!, new DOMRect(400, 0, 400, 300))
    document.elementsFromPoint = () => [overlay.image, document.body]
    overlay.setBar("out")
    overlay.align(true)
    expect(overlay.isInView).toBe(true)
  })

  it("only once what the site laid over the page is gone", () => {
    const overlay = showIn(new DOMRect(...PANE), new DOMRect(...PICTURE))
    const lightbox = document.createElement("div")
    lightbox.style.backgroundColor = "rgba(0, 0, 0, 0.9)"
    places.set(lightbox, new DOMRect(0, 0, 1280, 800))
    document.body.append(lightbox)
    document.elementsFromPoint = () => [lightbox, overlay.image, document.body]
    overlay.align(true)
    expect(overlay.isInView).toBe(false)

    lightbox.remove()
    document.elementsFromPoint = () => [overlay.image, document.body]
    overlay.align(true)
    expect(overlay.isInView).toBe(true)
  })
})

it("stays hidden with a turned picture", () => {
  const overlay = translateIn(`<img style="rotate: 4deg">`)
  overlay.image.style.visibility = "hidden"
  overlay.align(true)
  expect(overlay.screenRect).toBeNull()
  const frame = (overlay as unknown as { drawing: { frame: HTMLElement } }).drawing.frame
  expect(frame.style.display).toBe("none")
})
