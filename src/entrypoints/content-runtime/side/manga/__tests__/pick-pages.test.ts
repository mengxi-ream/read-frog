// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { pickChapter, pickMangaPages } from "../pick-pages"

/**
 * Puts `html` in the page. A picture is shown `data-box` large, one under the other. It has loaded,
 * but for one with `data-pending`, which is still to come, or `data-loading`, which came to nothing.
 */
function show(html: string, address = "/read/some-title/12") {
  window.history.replaceState(null, "", address)
  document.body.innerHTML = html
}

const sizeOf = (element: Element) =>
  (element.getAttribute("data-box") ?? "0x0").split("x").map(Number) as [number, number]

const page = (name: string, box = "800x1200") => `<img src="/p/${name}" data-box="${box}">`
const column = (...names: string[]) => names.map((name) => page(name)).join("")
const names = (elements: Element[]) =>
  elements.map((element) => element.getAttribute("src")?.split("/").at(-1))

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    // What is in a stack lies in one place, the rest one under the other.
    const shown = [
      ...document.querySelectorAll(
        "[data-box]:not([data-stack] [data-box] ~ *, [data-stack] :has([data-box]) ~ *)",
      ),
    ]
    const lying = this.closest("[data-stack]")?.querySelector("[data-box]") ?? this
    const before = shown.slice(0, Math.max(0, shown.indexOf(lying)))
    const top = before.reduce((sum, element) => sum + sizeOf(element)[1], 0)
    return new DOMRect(0, top, ...sizeOf(this))
  })
  const whenLoaded = (axis: 0 | 1) =>
    function (this: HTMLImageElement) {
      return this.matches("[data-loading], [data-pending]") ? 0 : sizeOf(this)[axis]
    }
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockImplementation(whenLoaded(0))
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockImplementation(whenLoaded(1))
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(function (
    this: HTMLImageElement,
  ) {
    return !this.hasAttribute("data-pending")
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
  document.head.replaceChildren()
  window.history.replaceState(null, "", "/")
})

describe("pickMangaPages", () => {
  it("takes the chapter's column, and none of what a site puts around it", () => {
    show(`
      <header>${page("logo.png", "800x300")}</header>
      <main>
        <div class="reader">${column("1.jpg", "2.jpg")}${page("ad.gif")}${column("3.jpg")}</div>
        <section>
          ${["a", "b", "c", "d"].map((name) => `<a href="/series/${name}">${page(`${name}.jpg`, "600x900")}</a>`).join("")}
        </section>
      </main>
      <aside>${page("chat.png", "700x900")}</aside>`)
    const { pages, holder } = pickMangaPages()
    expect(names(pages)).toEqual(["1.jpg", "2.jpg", "3.jpg"])
    expect(holder?.className).toBe("reader")
  })

  // manwa.me: 120 pictures of one address are what it shows till each page comes.
  it("takes no placeholder for a page", () => {
    show(`<div>${column("1.jpg", "2.jpg", "wait.png", "wait.png", "wait.png")}</div>`)
    expect(names(pickMangaPages().pages)).toEqual(["1.jpg", "2.jpg"])
  })

  it("takes none either once the last pages are to come, and it stands for one or two", () => {
    const wait = page("wait.jpg")
    show(page("1.jpg") + wait.repeat(3))
    expect(names(pickMangaPages().pages)).toEqual(["1.jpg"])
    show(column("1.jpg", "2.jpg", "3.jpg") + wait)
    expect(names(pickMangaPages().pages)).toEqual(["1.jpg", "2.jpg", "3.jpg"])
  })

  const linked = (picture: string, to: string) => `<a href="/works/${to}">${picture}</a>`

  it.each([
    ["an advert that is none", page("advert.jpg", "600x400")],
    [
      "the covers of two other works",
      linked(page("a.jpg", "200x300"), "a") + linked(page("b.jpg", "200x300"), "b"),
    ],
  ])("takes the page that is a link to the next one, beside %s", (_, other) => {
    show(`<div>${linked(page("1.jpg"), "13")}</div><section>${other}</section>`)
    expect(names(pickMangaPages().pages)).toEqual(["1.jpg"])
  })

  it("takes none of a list's covers, however large each is", () => {
    show(["a", "b", "c", "d"].map((name) => linked(page(`${name}.jpg`, "600x400"), name)).join(""))
    expect(pickMangaPages().pages).toEqual([])
  })

  // mayochuu.xyz: a double page is as wide as the column, and lower than the single ones.
  it.each([
    ["as high as the others", "1200x900"],
    ["lower, in a column without room for it", "800x600"],
  ])("takes a double page %s, and leaves a picture of another size", (_, double) => {
    const [single, map] = [page("1.jpg", "600x900"), page("map.jpg", "350x200")]
    show(`<div>${single}${page("2-3.jpg", double)}${map}</div>`)
    expect(names(pickMangaPages().pages)).toEqual(["1.jpg", "2-3.jpg"])
    const known = [{ width: 600, height: 900 }]
    expect(names(pickMangaPages(known).pages)).toEqual(["1.jpg", "2-3.jpg"])
  })

  // mangasushi.org: no page is shown like all the others. The double one has twice the shape of the
  // first only, and is as wide as the last only.
  it("takes the pages of a chapter whose scans differ in size", () => {
    const sizes = ["950x1350", "1080x767", "950x1430", "1080x1511"]
    show(`<div>${sizes.map((size, index) => page(`${index}.jpg`, size)).join("")}</div>`)
    expect(names(pickMangaPages().pages)).toEqual(["0.jpg", "1.jpg", "2.jpg", "3.jpg"])
  })

  // mangahere.cc has such an advert; a blog, its double pages large and the others as thumbnails.
  it.each([
    ["an advert of three to two", "600x900", "900x600", "1.jpg"],
    ["a small picture of that shape", "600x900", "320x240", "1.jpg"],
    ["a large one beside thumbnails", "212x318", "1600x1200", "2-3.jpg"],
  ])("takes %s for no double page", (_, single, other, taken) => {
    show(`<div>${page("1.jpg", single)}${page("2-3.jpg", other)}</div>`)
    expect(names(pickMangaPages().pages)).toEqual([taken])
  })

  // baramangaonline.com: the reader's canvas comes after its banner.
  it("takes no banner for a page by itself", () => {
    show(`<div>${page("banner.jpg", "600x200")}</div>`)
    expect(pickMangaPages().pages).toEqual([])
  })

  const canvas = '<canvas data-box="800x1200" width="800" height="1200"></canvas>'

  // poseidon-scans.net and namicomi.com: each page would have counted twice.
  it.each([
    ["a canvas over it", () => canvas],
    ["itself over it", (name: string) => page(name)],
  ])("takes a picture with %s for one page", (_, over) => {
    show(
      ["1.jpg", "2.jpg"].map((name) => `<div data-stack>${page(name)}${over(name)}</div>`).join(""),
    )
    const { pages } = pickMangaPages()
    expect(names(pages)).toEqual(["1.jpg", "2.jpg"])
  })

  it("takes the canvas alone where the picture under it is hidden", () => {
    const hidden = (name: string) => page(name).replace("<img", '<img style="opacity: 0"')
    show(
      ["1.jpg", "2.jpg"].map((name) => `<div data-stack>${hidden(name)}${canvas}</div>`).join(""),
    )
    expect(pickMangaPages().pages.map((element) => element.localName)).toEqual(["canvas", "canvas"])
  })

  it.each([
    ["the picture", () => `<picture>${page("1.jpg")}</picture>${canvas}`],
    ["the canvas", () => `${page("1.jpg")}<div>${canvas}</div>`],
  ])("takes them for one page where %s is in a wrapper of its own", (_, both) => {
    show(`<div data-stack>${both()}</div>${page("2.jpg")}`)
    expect(names(pickMangaPages().pages)).toEqual(["1.jpg", "2.jpg"])
  })

  it("takes each page of a reader that has them all in one place, with a canvas over each", () => {
    const slide = (name: string, opacity: number) =>
      `<div>${page(name).replace("<img", `<img style="opacity: ${opacity}"`)}${canvas.replace("<canvas", `<canvas style="opacity: ${opacity}"`)}</div>`
    show(`<div data-stack>${slide("1.jpg", 1)}${slide("2.jpg", 0)}${slide("3.jpg", 0)}</div>`)
    expect(names(pickMangaPages().pages)).toEqual(["1.jpg", "2.jpg", "3.jpg"])
  })

  // poseidon-scans.net: the canvases are there first, 300 pixels wide and laid across.
  it("takes no canvas over a picture that is still to come, nor for a strip", () => {
    const blank = '<canvas data-box="800x1200" style="position: absolute"></canvas>'
    const loading = (name: string) => page(name).replace("<img", "<img data-pending")
    show(
      `<div data-stack>${page("1.jpg")}${blank}</div>` +
        ["2.jpg", "3.jpg", "4.jpg", "5.jpg"]
          .map((name) => `<div data-stack>${loading(name)}${blank}</div>`)
          .join(""),
    )
    expect(pickMangaPages()).toMatchObject({
      pages: [document.querySelector("img")],
      strips: false,
    })
  })

  it("leaves the hidden pages of a reader that shows one at a time", () => {
    show(page("1.jpg") + page("2.jpg").replace("<img", '<img style="opacity: 0"'))
    expect(names(pickMangaPages().pages)).toEqual(["1.jpg", "2.jpg"])
  })

  it.each([
    ["a transparent picture", '<img src="data:image/gif;base64,R0lGOD" data-box="800x1200">'],
    ["one without an address", '<img data-box="800x1200">'],
    ["one that didn't load", '<img src="/404.png" data-box="800x1200" data-loading>'],
  ])("takes the canvas where %s lies over it", (_, shield) => {
    show(`<div data-stack>${canvas}${shield}</div>`.repeat(3))
    expect(pickMangaPages().pages.map((element) => element.localName)).toEqual([
      "canvas",
      "canvas",
      "canvas",
    ])
  })

  it("tells the strips of cut pages from pages", () => {
    const strip = (name: string) =>
      `<img src="/p/${name}" data-box="800x380" style="position:absolute">`
    show(`<div>${strip("1a.jpg")}${strip("1b.jpg")}${strip("1c.jpg")}</div>`)
    expect(pickMangaPages().strips).toBe(true)
    show(
      `<div>${page("1.jpg", "800x380")}${page("2.jpg", "800x380")}${page("3.jpg", "800x380")}</div>`,
    )
    expect(pickMangaPages()).toMatchObject({ strips: false, pages: { length: 3 } })
  })

  it("takes only pictures like the pages the reader has seen, once there are any", () => {
    show(
      `<div>${column("1.jpg", "2.jpg")}</div><section>${page("poster.jpg", "1200x9000")}${page("poster-2.jpg", "1200x9000")}</section>`,
    )
    expect(names(pickMangaPages().pages)).toEqual(["poster.jpg", "poster-2.jpg"])
    const known = [{ width: 800, height: 1200 }]
    expect(names(pickMangaPages(known).pages)).toEqual(["1.jpg", "2.jpg"])
    // A reader that fits its pages to the window shows them as high, and each as wide as it is.
    show(`<div>${page("3.jpg", "690x1200")}</div>`)
    expect(names(pickMangaPages(known).pages)).toEqual(["3.jpg"])
  })

  it("takes a page once it is loaded", () => {
    show(`<div>${column("1.jpg")}<img src="/p/2.jpg" data-box="800x1200" data-loading></div>`)
    expect(names(pickMangaPages().pages)).toEqual(["1.jpg"])
  })
})

describe("pickChapter", () => {
  const reader = `<h1>Some title</h1><div>${column("1.jpg", "2.jpg", "3.jpg")}</div>`

  it.each([
    ["the address of a reader", "/read/some-title/12", ""],
    ["a chapter's number in the title", "/x/123", "<h1>終電のあと 第3話</h1>"],
    ["a chapter's number in the reader's language", "/kizi-bolum-149/", ""],
    ["a Russian one", "/x/123", "<h1>Том 2. Глава 14</h1>"],
    ["an address that can't be decoded", "/read/%E0%A4%A", ""],
  ])("finds the pages by %s", (_, address, heading) => {
    show(heading + reader, address)
    expect(pickChapter()?.pages).toHaveLength(3)
  })

  it("finds the page of a one-page reader with an advert before it, and the comments below", () => {
    show(
      `<div>${page("advert.jpg", "300x250")}<div id="reader">${page("1.jpg")}</div><p>${"word ".repeat(120)}</p></div>`,
    )
    expect(pickChapter()).toMatchObject({ holder: document.querySelector("#reader"), text: 0 })
  })

  // nikkangecchan.jp and pixhentai.com: the text is of the pages between, which are still to load.
  it.each([
    ["a banner far above", page("banner.jpg", "780x390"), page("1.jpg") + page("2.jpg")],
    ["another page far above", page("1.jpg"), page("2.jpg")],
  ])("finds a page of a chapter with %s", (_, above, below) => {
    const boxed = (html: string) => html.replaceAll(/<img[^>]*>/g, "<figure>$&</figure>")
    show(`${boxed(above)}<p>${"word ".repeat(300)}</p>${boxed(below)}`)
    expect(names(pickChapter()?.pages ?? [])).toEqual(["1.jpg"])
  })

  it.each([
    ["nothing of the page speaks of manga", "/holidays/photos", reader],
    ["it is a site's front page", "/", `<h1>Manga</h1>${reader}`],
    [
      "there is a product to buy",
      "/manga/12",
      `<div itemscope itemtype="https://schema.org/Product">${reader}</div>`,
    ],
    [
      "there is an article about manga",
      "/manga/12",
      `<script type="application/ld+json">{"@type":"NewsArticle"}</script>${reader}`,
    ],
    [
      "there is much text among the pictures",
      "/manga/12",
      `<div>${["1.jpg", "2.jpg", "3.jpg"].map((name) => `${page(name)}<p>${"word ".repeat(120)}</p>`).join("")}</div>`,
    ],
    [
      "there is as much among pictures that each have a box of their own",
      "/manga/12",
      `<div>${["1.jpg", "2.jpg", "3.jpg"].map((name) => `<figure>${page(name)}</figure><p>${"word ".repeat(120)}</p>`).join("")}</div>`,
    ],
  ])("finds none where %s", (_, address, html) => {
    show(html, address)
    expect(pickChapter()).toBeNull()
  })
})
