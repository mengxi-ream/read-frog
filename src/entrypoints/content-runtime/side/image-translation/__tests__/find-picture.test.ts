// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { isClickOn } from "../find-picture"

afterEach(() => {
  document.head.replaceChildren()
  document.body.replaceChildren()
  Reflect.deleteProperty(document, "elementsFromPoint")
})

/** A picture of 400 × 300 with a link over it, where that is and how large the layer it draws. */
function layLink(box: [number, number, number, number], layer: [number, number]) {
  document.head.innerHTML = `<style>a::after { content: ""; position: absolute;
    width: ${layer[0]}px; height: ${layer[1]}px }</style>`
  document.body.innerHTML = `<div><img src="https://site.example/a.png"><a>Read</a></div>`
  const image = document.querySelector("img")!
  const link = document.querySelector("a")!
  for (const [name, value] of Object.entries({
    naturalWidth: 800,
    naturalHeight: 600,
    complete: true,
  }))
    Object.defineProperty(image, name, { value })
  image.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300)
  link.getBoundingClientRect = () => new DOMRect(...box)
  // jsdom has no layout to hit.
  document.elementsFromPoint = () => [link, image, document.body]
  return image
}

describe("a click where a link of the site's is over the picture", () => {
  it.each([
    ["on the picture, under a link stretched over the card", [0, 320, 60, 20], [400, 380], true],
    ["on that link's own words", [80, 90, 60, 20], [400, 380], false],
    ["beside a button that reaches further than it looks", [115, 90, 30, 30], [54, 54], false],
  ] as const)("is %s", (_name, box, layer, isOnPicture) => {
    const image = layLink([...box], [...layer])
    expect(isClickOn(image, { x: 100, y: 100 })).toBe(isOnPicture)
  })
})
