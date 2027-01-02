// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import {
  clippingAncestors,
  coveredPages,
  drawnRect,
  isFixedIn,
  stackingIndex,
} from "../page-geometry"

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
  Reflect.deleteProperty(document, "elementsFromPoint")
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

// A component of the site's shows the picture it is given in a slot, or one of its own.
it.each([
  ["in a slot", (host: HTMLElement) => host, "<slot></slot>"],
  ["of its own", (host: HTMLElement) => host.shadowRoot!.querySelector("i")!, "<i></i>"],
])("goes by what is around a picture in a shadow tree, one %s", (_name, parentIn, place) => {
  const host = document.createElement("div")
  host.style.cssText = "position: fixed; z-index: 7"
  document.body.append(host)
  const style = "position: relative; z-index: 3; overflow: hidden"
  host.attachShadow({ mode: "open" }).innerHTML = `<div style="${style}">${place}</div>`
  const pane = host.shadowRoot!.querySelector("div")!
  const picture = document.createElement("img")
  parentIn(host).append(picture)
  expect(stackingIndex(picture, document.body)).toBe("7")
  expect(stackingIndex(picture, host)).toBe("3")
  expect(isFixedIn(picture, document.body)).toBe(true)
  expect(clippingAncestors(picture, document.body)).toEqual([pane])
})

it("finds the panes that clip a page, not the container itself", () => {
  const picture = pictureIn(["overflow: auto", "", "overflow: hidden"])
  const [outer, , inner] = [...document.querySelectorAll("div")]
  expect(clippingAncestors(picture, document.body)).toEqual([inner, outer])
  expect(clippingAncestors(picture, outer!)).toEqual([inner])
})

// `overflow` counts only on a box, which an inline one and `display: contents` haven't.
it.each(["display: inline", "display: contents"])(
  "finds no pane in a wrapper with %s",
  (display) => {
    const picture = pictureIn(["overflow: hidden", `${display}; overflow: hidden`])
    expect(clippingAncestors(picture, document.body)).toEqual([document.querySelector("div")])
  },
)

describe("a page laid out past the boxes around it", () => {
  const HIDDEN = "overflow: hidden"

  it.each([
    ["a fixed reader in an app's wrapper", [HIDDEN, "position: fixed"], "", []],
    ["a fixed picture", [HIDDEN, "position: relative; overflow: hidden"], "position: fixed", []],
    [
      "a picture placed in a box further out",
      ["position: relative; overflow: hidden", HIDDEN],
      "position: absolute",
      [0],
    ],
    // What holds the fixed ones inside it clips them, and what clips it does too.
    [
      "a fixed picture held by a box that is moved",
      [HIDDEN, "transform: translateZ(0); overflow: hidden", HIDDEN],
      "position: fixed",
      [1, 0],
    ],
  ])("is clipped only by those that hold it: %s", (_, wrappers, style, clipping) => {
    const picture = pictureIn(wrappers, style)
    const boxes = [...document.body.querySelectorAll("div")]
    expect(clippingAncestors(picture, document.body)).toEqual(clipping.map((index) => boxes[index]))
  })
})

describe("the pages another one lies over", () => {
  /** Pages at these places, each over the ones before it. */
  function pagesAt(places: [left: number, top: number, width: number, height: number][]) {
    const pages = places.map((place) => {
      const picture = pictureIn([])
      picture.getBoundingClientRect = () => new DOMRect(...place)
      return picture
    })
    document.elementsFromPoint = (x, y) =>
      [...pages].reverse().filter((page) => {
        const { left, right, top, bottom } = page.getBoundingClientRect()
        return page.style.pointerEvents !== "none" && x > left && x < right && y > top && y < bottom
      })
    return pages
  }

  const FULL = [100, 0, 500, 700] as const

  it("are all of a stack but the one on top", () => {
    const pages = pagesAt([[...FULL], [...FULL], [...FULL]])
    expect([...coveredPages(pages, new Set(pages))]).toEqual(pages.slice(0, 2))
  })

  it("are none side by side, or where the next one only comes over an edge", () => {
    const pages = pagesAt([
      [0, 0, 500, 700],
      [496, 0, 500, 700],
      [0, 650, 500, 700],
    ])
    expect([...coveredPages(pages, new Set(pages))]).toEqual([])
  })

  it("don't count one that still shows beside the one being drawn over it", () => {
    const pages = pagesAt([[...FULL], [260, 0, 500, 700]])
    expect([...coveredPages(pages, new Set(pages))]).toEqual([])
  })

  // An empty canvas for a reader's marks, say.
  it("don't count one that only something see-through lies over", () => {
    const [under, page, layer] = pagesAt([[...FULL], [...FULL], [...FULL]])
    const opaque = new Set([under!, page!])
    expect([...coveredPages([under!, page!, layer!], opaque)]).toEqual([under])
  })

  it("are those a curtain of the site's hides, not one it only reaches", () => {
    const [before, page, curtain] = pagesAt([
      [-400, 0, 500, 700],
      [100, 0, 500, 700],
      [0, 0, 101, 700],
    ])
    const pages = [before!, page!]
    expect([...coveredPages(pages, new Set(pages), [curtain!])]).toEqual([before])
    expect([...coveredPages(pages, new Set(pages))]).toEqual([])
  })

  it("don't count one that lets the pointer through, which nothing tells of", () => {
    const pages = pagesAt([[...FULL], [...FULL]])
    pages[0]!.style.pointerEvents = "none"
    expect([...coveredPages(pages, new Set(pages))]).toEqual([])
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
    const style = getComputedStyle(picture)
    const look = { element: picture, style, objectFit: "contain", objectPosition }
    expect(drawnRect(picture, new DOMRect(0, 0, 300, 150), look).drawn.left).toBeCloseTo(left)
  })
})
