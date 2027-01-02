// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { lateAddresses, LateFile } from "../late-pictures"

const { sendMessageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))

const PLACEHOLDER = "https://manga.example/loading.jpg"

function picture(attributes: Record<string, string>) {
  const image = document.createElement("img")
  for (const [name, value] of Object.entries(attributes)) image.setAttribute(name, value)
  return image
}

describe("where the pictures are that a site is still to put in its document", () => {
  const at = (path: string) => `https://cdn.manga.example/${path}`

  /** What is found of a place with `attributes`, after pages that have those of `pages`. */
  function find(pages: Record<string, string>[], attributes: Record<string, string>) {
    const place = picture({ src: PLACEHOLDER, ...attributes })
    return lateAddresses([place], pages.map(picture)).get(place) ?? null
  }

  it.each([
    ["data-src", at("c1/1.jpg"), at("c1/3.jpg")],
    ["data-url", at("c1/1.jpg?type=q90"), at("c1/3.jpg?type=q90")],
    ["data-lazy", "//cdn.manga.example/c1/1.jpg", "//cdn.manga.example/c1/3.jpg"],
    ["data-original", " https://cdn.manga.example/c1/1.jpg ", at("c1/3.jpg")],
    // One address tells as much as another: this has no name of a file's.
    ["data-src", at("image/f00"), at("image/ba7")],
  ])("is in the attribute that has what the pages show: %s", (name, shown, late) => {
    const src = new URL(shown.trim(), document.baseURI).href
    const expected = new URL(late, document.baseURI).href
    expect(find([{ src, [name]: shown }], { [name]: late })).toBe(expected)
  })

  it("is read as the browser would, from the page's own address", () => {
    const { origin } = window.location
    const page = { src: `${origin}/p/1.webp`, "data-src": "/p/1.webp" }
    expect(find([page], { "data-src": "/p/3.webp" })).toBe(`${origin}/p/3.webp`)
  })

  it.each([
    ["of the file that the site has yet to decrypt", "blob:https://manga.example/1", "c1/1.jpg"],
    ["on another of the site's servers", "https://two.manga.example/c1/1.jpg", "c1/1.jpg"],
    ["that the site has yet to sign", at("c1/1.jpg?token=77aa"), "c1/1.jpg"],
  ])("isn't told by an address %s", (_, src, own) => {
    expect(find([{ src, "data-src": at(own) }], { "data-src": at("c1/3.jpg") })).toBeNull()
  })

  it("isn't taken from the attribute for a thumbnail", () => {
    const attributes = (n: number) => ({
      "data-thumb": at(`s/${n}.jpg`),
      "data-src": at(`${n}.jpg`),
    })
    expect(find([{ src: at("1.jpg"), ...attributes(1) }], attributes(3))).toBe(at("3.jpg"))
    expect(find([{ src: at("1.jpg"), "data-thumb": at("s/1.jpg") }], attributes(3))).toBe(
      at("3.jpg"),
    )
  })

  it("is told by most of the pages, where one shows something else for now", () => {
    const pages = [1, 2].map((n) => ({ src: at(`${n}.jpg`), "data-src": at(`${n}.jpg`) }))
    const waiting = { src: PLACEHOLDER, "data-src": at("3.jpg") }
    expect(find([...pages, waiting], { "data-src": at("4.jpg") })).toBe(at("4.jpg"))
    expect(find([pages[0]!, waiting], { "data-src": at("4.jpg") })).toBeNull()
  })

  // The pages on screen as the chapter opens were never to come, and have no such attribute.
  describe("where the pages have no such attribute", () => {
    const PAGE = { src: at("c1/Zm9v/1.webp"), alt: "Page 1", "data-index": "1" }

    it("is the address made like theirs, be it in a folder of its own", () => {
      const place = { "data-index": "3", "data-src": at("c1/YmFy/3.webp") }
      expect(find([PAGE], place)).toBe(at("c1/YmFy/3.webp"))
    })

    it.each([
      ["on another server", "https://ads.example/c1/YmFy/3.webp"],
      ["of another depth", at("covers/3.webp")],
      ["of another type of file", at("c1/YmFy/3.gif")],
      ["with parameters that theirs don't have", at("c1/YmFy/3.webp?width=120")],
    ])("is none %s", (_, address) => {
      expect(find([PAGE], { "data-src": address })).toBeNull()
    })

    it("is none of two", () => {
      const place = { "data-src": at("c1/YmFy/3.webp"), "data-full": at("c1/YmFy/3-full.webp") }
      expect(find([PAGE], place)).toBeNull()
      // The same one twice is one.
      const again = { "data-src": at("c1/YmFy/3.webp"), "data-full": at("c1/YmFy/3.webp") }
      expect(find([PAGE], again)).toBe(at("c1/YmFy/3.webp"))
    })
  })

  it.each([
    ["a list of addresses", `${at("1.jpg")} 1x, ${at("1-2x.jpg")} 2x`],
    ["a number", "3"],
    ["a word", "lazy"],
    ["no address at all", "https://"],
  ])("is not in %s", (_, value) => {
    expect(find([{ src: at("1.jpg"), "data-src": at("1.jpg") }], { "data-src": value })).toBeNull()
  })

  // The background could read it, where the page itself can't.
  it("is never a file on the reader's computer", () => {
    const own = { src: "file:///Users/reader/1.jpg", "data-src": "file:///Users/reader/1.jpg" }
    expect(find([own], { "data-src": "file:///Users/reader/2.jpg" })).toBeNull()
  })
})

describe("the file of a picture that is still to come", () => {
  const ADDRESS = "https://cdn.manga.example/c1/3.jpg"
  const FILE = { base64: "AAAA", width: 800, height: 1200 }

  beforeEach(() => {
    window.history.replaceState(null, "", "/c1?page=1")
  })

  afterEach(() => {
    sendMessageMock.mockReset()
    window.history.replaceState(null, "", "/")
  })

  it("is fetched once, as the page would ask for it, and goes as it came", async () => {
    sendMessageMock.mockResolvedValue(FILE)
    const place = picture({ "data-src": ADDRESS })
    place.referrerPolicy = "no-referrer"
    const file = new LateFile(ADDRESS, place)
    expect(file).toMatchObject({ base64: "", width: 0, height: 0 })

    const fetched = file.fetch(() => true)
    expect(await file.fetch(() => true)).toBe(false)
    expect(await fetched).toBe(true)
    expect(sendMessageMock.mock.calls).toEqual([
      ["fetchMangaImageBytes", { url: ADDRESS, page: window.location.origin, referrer: "" }],
    ])
    expect(file).toMatchObject(FILE)
    expect(file.capture()).toEqual({
      kind: "source",
      method: "address",
      source: { kind: "bytes", base64: "AAAA" },
    })
  })

  it.each([
    ["its server refused it", async () => ({ reason: "refused", status: 403 })],
    ["the background is gone", async () => Promise.reject(new Error("no receiver"))],
    ["it isn't as large as a page", async () => ({ ...FILE, width: 120 })],
  ])("stays empty where %s", async (_, answer) => {
    sendMessageMock.mockImplementation(answer)
    const file = new LateFile(ADDRESS, picture({}))
    expect(await file.fetch(({ width }) => width === FILE.width)).toBe(true)
    expect(file).toMatchObject({ base64: "", width: 0, height: 0 })
    expect(file.capture()).toBeNull()
  })
})
