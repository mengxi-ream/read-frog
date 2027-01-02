// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { BUTTONS_MIN_SIZE, isClickOn, pickableAt, pictureAt } from "../find-picture"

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

const POINT = { x: 100, y: 100 }

/**
 * A page of `html` and `css`, whose every element is 400 × 300 but for those of `boxes`; what has an
 * `id` is hit, the last one on top.
 */
function layOut(html: string, css = "", boxes: Record<string, DOMRect> = {}) {
  document.head.innerHTML = `<style>${css}</style>`
  document.body.innerHTML = html
  for (const element of document.body.querySelectorAll<HTMLElement>("*")) {
    element.getBoundingClientRect = () => boxes[element.id] ?? new DOMRect(0, 0, 400, 300)
    if (element instanceof HTMLImageElement) {
      element.src ||= "https://site.example/a.png"
      Object.defineProperty(element, "naturalWidth", { value: 800 })
    }
  }
  const hits = [...document.body.querySelectorAll("[id]")].reverse()
  document.elementsFromPoint = () => [...hits, document.body]
  return pictureAt(POINT, BUTTONS_MIN_SIZE)
}

describe("the picture at a point", () => {
  const LETS_THROUGH = ".through, .through * { pointer-events: none }"

  it("is found however deep in what the pointer hits, where it lets that through", () => {
    const html = `<div id="card"><div class="through"><div><picture><img></picture></div></div></div>`
    expect(layOut(html, LETS_THROUGH)).toBe(document.querySelector("img"))
  })

  const WINDOW = new DOMRect(0, 0, 1280, 900)
  const SHADE = `#over { position: fixed; background-color: rgba(0, 0, 0, 0.4) }`
  // X's new web app has the pictures of its posts so for a visitor who isn't signed in.
  it.each([
    ["is found", "under a link over it", "", {}, true],
    ["is found", "under a shade of its own", SHADE.replace("fixed", "absolute"), {}, true],
    ["isn't found", "under a dialog's backdrop", SHADE, { over: WINDOW }, false],
    [
      "isn't found",
      "where its slider cuts it off",
      `.slider { overflow: hidden }`,
      { slider: new DOMRect(200, 0, 400, 300) },
      false,
    ],
  ])("%s where the site makes it inert, %s", (_name, _where, css, boxes, isFound) => {
    const html = `<div id="card"><div id="slider" class="slider"><div class="inert"><img alt="Image">
      </div></div><a id="over">View media</a></div>`
    layOut(html, css, boxes)
    document.querySelector<HTMLElement>(".inert")!.inert = true
    const image = document.querySelector("img")!
    expect(pictureAt(POINT, BUTTONS_MIN_SIZE)).toBe(isFound ? image : null)
    expect(isClickOn(image, POINT)).toBe(isFound)
  })

  // react-native-web draws a picture as a background, and lays a see-through `<img>` over that.
  it.each([
    ["is found over the same picture", "a.png", "cover", true],
    ["isn't found over another one", "other.png", "cover", false],
    ["isn't found over one sized as we can't follow", "a.png", "100px 75px", false],
  ])("%s, where no one sees the `<img>` itself", (_name, file, size, isFound) => {
    const html = `<div><div id="background" style='background-size: ${size};
      background-image: url("https://site.example/${file}")'></div>
      <img id="picture" style="opacity: 0"></div>`
    expect(layOut(html)).toBe(isFound ? document.querySelector("img") : null)
  })

  it("is the one on top of those that let the pointer through", () => {
    const html = `<div id="card" class="through"><img class="blurred"><img class="sharp"></div>`
    expect(layOut(html, LETS_THROUGH)?.className).toBe("sharp")
  })

  // A glow or a grain behind a section would bring the buttons out wherever the pointer rests.
  const BEHIND = `<div><div class="through"><div><img class="pattern"></div></div></div>`
  const SECTION = new DOMRect(0, 0, 1280, 900)
  it.each([
    ["behind a far larger section", `<main id="main">${BEHIND}</main>`, { main: SECTION }, false],
    ["behind a text", `<main id="main">${BEHIND}<p id="text">Words</p></main>`, {}, false],
    [
      "under a text, where the site says what it shows",
      `<main id="main">${BEHIND.replace("<img", `<img alt="A map"`)}<p id="text">Words</p></main>`,
      {},
      true,
    ],
  ])("is or isn't one that lets the pointer through %s", (_name, html, boxes, isFound) => {
    expect(layOut(html, LETS_THROUGH, boxes)?.className).toBe(isFound ? "pattern" : undefined)
    // It has a frame while the reader picks one, and its passages take their clicks from then on.
    const image = document.querySelector("img")!
    expect(pickableAt(POINT)).toBe(image)
    expect(isClickOn(image, { x: 300, y: 250 })).toBe(true)
  })

  const LINE = new DOMRect(420, 20, 500, 40)
  it.each([
    ["that is seen by no one", `<a id="link" style="opacity: 0">Words</a>`, {}],
    ["whose words are elsewhere", `<a id="link">Words</a>`, { link: LINE }],
  ])("is a card's own photo, under a link over the card %s", (_name, link, boxes) => {
    const html = `<article id="card">${BEHIND}${link}</article>`
    const card = new DOMRect(0, 0, 1000, 400)
    expect(layOut(html, LETS_THROUGH, { card, ...boxes })?.className).toBe("pattern")
  })

  const LAYER = `content: ""; position: absolute`
  const BELOW = new DOMRect(10, 320, 90, 30)
  it.each([
    [
      "under the layer of a link that looks like a button",
      `<div><img id="picture"><a id="link"></a></div>`,
      `a { background-color: rgb(13, 110, 253) } a::after { ${LAYER} }`,
      { link: BELOW },
      true,
    ],
    [
      "in a card that draws a shade over all it holds",
      `<div><img id="picture"><div id="card"></div></div>`,
      `#card { background-color: rgb(255, 255, 255) } #card::before { ${LAYER} }`,
      {},
      true,
    ],
    [
      "in a white card whose layer over it the browser finds as that",
      `<div><img id="picture"><div id="card"></div></div>`,
      `#card { background-color: rgb(255, 255, 255) }`,
      {},
      true,
    ],
    [
      "but not under another card that does",
      `<div><img id="picture"></div><div id="card"></div>`,
      `#card { background-color: rgb(255, 255, 255) } #card::before { ${LAYER} }`,
      {},
      false,
    ],
    [
      "nor under the backdrop of a dialog",
      `<div><img id="picture"></div><div id="dialog"></div>`,
      `#dialog::before { ${LAYER}; position: fixed; background-color: rgba(0, 0, 0, 0.5) }`,
      { dialog: BELOW },
      false,
    ],
    [
      "but under what only closes a menu",
      `<div><img id="picture"></div><div id="menu"></div>`,
      `#menu { background-color: rgb(255, 255, 255) } #menu::before { ${LAYER}; position: fixed }`,
      { menu: BELOW },
      true,
    ],
  ])("is found %s", (name, html, css, boxes, isFound) => {
    layOut(html, css, boxes)
    const image = document.querySelector("img")!
    // The card is hit for the layer, and holds the picture.
    if (/^in a .*card/.test(name)) document.querySelector("#card")!.append(image)
    expect(pictureAt(POINT, BUTTONS_MIN_SIZE)).toBe(isFound ? image : null)
  })
})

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
