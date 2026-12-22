// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { clippingAncestors, drawnRect, stackingIndex } from "../page-geometry"

/** A picture in `wrappers`, outermost first, each given its inline style. */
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
  parent.append(picture)
  return picture
}

afterEach(() => {
  document.body.replaceChildren()
})

describe("the z-index that has something in <body> right above a page", () => {
  it.each([
    [
      "that of the outermost stacking context",
      ["position: relative; z-index: 10", "position: relative; z-index: 50"],
      "",
      "10",
    ],
    ["the picture's own", [], "position: relative; z-index: 3", "3"],
    ["a flex item's, which needs no position", ["display: flex", "z-index: 7"], "", "7"],
    ["none for a block that has one without a position", ["z-index: 9"], "", "auto"],
    // Else it would be over a header of the site's that lies over the picture itself.
    [
      "not that of one inside a wrapper that keeps it in",
      ["transform: translateZ(0)"],
      "position: relative; z-index: 50",
      "0",
    ],
    ["nor in a see-through one", ["opacity: 0.99", "position: relative; z-index: 5"], "", "0"],
    ["nor in a fixed one", ["position: fixed"], "position: relative; z-index: 5", "0"],
  ])("is %s", (_, wrappers, style, index) => {
    expect(stackingIndex(pictureIn(wrappers, style), document.body)).toBe(index)
  })

  it("counts only the contexts inside the element it is for", () => {
    const picture = pictureIn(["position: fixed; z-index: 1000", "position: relative; z-index: 2"])
    expect(stackingIndex(picture, document.body.firstElementChild!)).toBe("2")
  })
})

it("finds the panes that clip a page, not the container itself", () => {
  const picture = pictureIn(["overflow: auto", "", "overflow: hidden"])
  const [outer, , inner] = [...document.querySelectorAll("div")]
  expect(clippingAncestors(picture, document.body)).toEqual([inner, outer])
  expect(clippingAncestors(picture, outer!)).toEqual([inner])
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
