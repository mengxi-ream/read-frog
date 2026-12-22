// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { drawnRect, MangaPageOverlay } from "../overlay"

/** A page picture in `wrappers`, outermost first, each given its inline style. */
function pictureIn(wrappers: string[], pictureStyle = "") {
  let parent: HTMLElement = document.body
  for (const style of wrappers) {
    const wrapper = document.createElement("div")
    wrapper.setAttribute("style", style)
    parent.append(wrapper)
    parent = wrapper
  }
  const picture = document.createElement("img")
  picture.setAttribute("style", pictureStyle)
  picture.getBoundingClientRect = () => new DOMRect(0, 0, 800, 1200)
  parent.append(picture)
  return picture
}

/** The z-index the translation gets over `picture`. */
function overlayIndex(picture: HTMLImageElement) {
  const overlay = new MangaPageOverlay(picture)
  overlay.align(true)
  // As a plain z-index, the host's own `all: initial !important` would undo it.
  expect(overlay.host.style.zIndex).toBe("")
  return overlay.host.style.getPropertyValue("--rf-manga-z")
}

afterEach(() => {
  document.body.replaceChildren()
  Reflect.deleteProperty(document, "fullscreenElement")
})

// Webtoons' reader sits in `#container { position: relative; z-index: 10 }`: an overlay
// below 10 was drawn under the page.
describe("the overlay's place among the page's stacking contexts", () => {
  it("takes the outermost one the picture is in", () => {
    const picture = pictureIn([
      "position: relative; z-index: 10",
      "position: relative; z-index: 50",
    ])
    expect(overlayIndex(picture)).toBe("10")
  })

  it("counts the picture's own", () => {
    expect(overlayIndex(pictureIn([], "position: relative; z-index: 3"))).toBe("3")
  })

  it("counts a flex item's, which needs no position, and not a block's without one", () => {
    expect(overlayIndex(pictureIn(["display: flex", "z-index: 7"]))).toBe("7")
    document.body.replaceChildren()
    expect(overlayIndex(pictureIn(["z-index: 9"]))).toBe("auto")
  })

  // The reader's own index is no longer around the overlay, which would cover its buttons.
  it("counts only those inside the element in full screen, where the overlay goes", () => {
    const picture = pictureIn(["position: fixed; z-index: 1000", "position: relative; z-index: 2"])
    const reader = document.body.firstElementChild!
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: reader })
    expect(overlayIndex(picture)).toBe("2")
  })
})

// The picture may be one the page can't read itself: the background gets it with the cookies.
it("keeps what it draws from the page's scripts", () => {
  expect(new MangaPageOverlay(pictureIn([])).host.shadowRoot).toBeNull()
})

describe("an overlay whose picture moves", () => {
  it("goes with it, and says when it is still", () => {
    const picture = pictureIn([])
    const overlay = new MangaPageOverlay(picture)
    overlay.align()
    expect(overlay.trail()).toBe(false)

    picture.getBoundingClientRect = () => new DOMRect(-300, 0, 800, 1200)
    expect(overlay.trail()).toBe(true)
    expect(overlay.trail()).toBe(false)
  })

  it("stays put while the page scrolls both", () => {
    const picture = pictureIn([])
    const overlay = new MangaPageOverlay(picture)
    overlay.align()
    picture.getBoundingClientRect = () => new DOMRect(0, -500, 800, 1200)
    vi.spyOn(overlay.host, "getBoundingClientRect").mockReturnValue(new DOMRect(0, -500, 0, 0))
    expect(overlay.trail()).toBe(false)
  })
})

// A 200 × 300 picture in a box of 600 × 300 pixels, shown at half its size.
describe("where object-position puts a picture", () => {
  it.each([
    ["50% 50%", 100],
    ["0% 0%", 0],
    ["100% 100%", 200],
    ["0px 0px", 0],
    ["10px 20px", 5],
    ["-10px 0px", -5],
    ["calc(100% - 10px) 0px", 195],
    ["calc(50% + 10px) calc(10px + 5%)", 105],
  ])("%s", (objectPosition, left) => {
    const picture = pictureIn([])
    Object.defineProperties(picture, {
      naturalWidth: { value: 200 },
      naturalHeight: { value: 300 },
      offsetWidth: { value: 600 },
      offsetHeight: { value: 300 },
    })
    const style = { objectFit: "contain", objectPosition } as CSSStyleDeclaration
    expect(drawnRect(picture, new DOMRect(0, 0, 300, 150), style).drawn.left).toBeCloseTo(left)
  })
})
