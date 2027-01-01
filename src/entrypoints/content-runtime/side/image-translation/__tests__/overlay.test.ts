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
  const overlay = new ImageOverlay(image, () => {})
  overlay.setResult(REDRAWN)
  overlay.align(true)
  return overlay
}

const drawing = () => document.querySelector("read-frog-manga-page")!
const before = (selector: string) => drawing().nextElementSibling?.matches(selector)

beforeEach(() => {
  places = new Map()
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    // The square that tells whether a layer is the right way round.
    const aside = this.matches(".rf-probe") && (this as HTMLElement).style.translate ? 100 : 0
    return places.get(this) ?? new DOMRect(aside, aside, 100, 100)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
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

it("stays hidden with a turned picture", () => {
  const overlay = translateIn(`<img style="rotate: 4deg">`)
  overlay.image.style.visibility = "hidden"
  overlay.align(true)
  expect(overlay.screenRect).toBeNull()
  const frame = (overlay as unknown as { drawing: { frame: HTMLElement } }).drawing.frame
  expect(frame.style.display).toBe("none")
})
