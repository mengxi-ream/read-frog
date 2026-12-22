// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { MangaPageOverlay } from "../overlay"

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
  const frame = overlay.host.shadowRoot!.querySelector<HTMLElement>(".rf-frame")!
  // Never on the host, where its own `all: initial !important` would undo it.
  expect(overlay.host.style.zIndex).toBe("")
  return frame.style.zIndex
}

afterEach(() => {
  document.body.replaceChildren()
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
})
