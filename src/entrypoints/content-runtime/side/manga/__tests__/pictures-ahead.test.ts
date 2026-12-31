// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { LoadedPictures, pagesAfter, pictureId } from "../pictures-ahead"

const at = (address: string) => `img:https://${address}`

describe("the number in a picture's name", () => {
  it.each([
    ["the next one", "i3.example/g/12/3.webp", "i3.example/g/12/4.webp", 1],
    ["one of another format, on another server", "i3.example/g/3.webp", "i7.example/g/6.jpg", 3],
    ["one written with zeros", "a.example/c/009.jpg", "a.example/c/010.jpg", 1],
    ["one with a number of its own after it", "a.example/c/2_6325.jpg", "a.example/c/3_1.jpg", 1],
    ["one whose name isn't in Latin letters", "a.example/%E9%A1%B59.jpg", "a.example/页10.jpg", 1],
    ["the one before", "a.example/c/3.jpg", "a.example/c/2.jpg", -1],
    [
      "itself with another token",
      "a.example/3.jpg?key=0123456789",
      "a.example/3.jpg?key=9876543210",
      0,
    ],
  ])("tells how far %s is", (_, one, other, pages) => {
    expect(pagesAfter(at(one), at(other))).toBe(pages)
  })

  it.each([
    ["a thumbnail", "i.example/g/12/3.webp", "i.example/g/12/4t.webp"],
    ["one in another folder", "i.example/g/12/3.webp", "i.example/g/13/4.webp"],
    ["one on another site", "i.example/3.webp", "ads.example/4.webp"],
    ["one without a number", "i.example/cover.webp", "i.example/back.webp"],
  ])("says nothing of %s", (_, one, other) => {
    expect(pagesAfter(at(one), at(other))).toBeNull()
  })

  it.each(["blob:https://a.example/1-2-3", "strips:img:https://a.example/1.jpg", "print:123"])(
    "isn't looked for in %s",
    (key) => {
      expect(pagesAfter(key, key)).toBeNull()
      expect(pictureId(key)).toBe(key)
    },
  )

  it("stays with a picture whose token changes, and not with one of another chapter", () => {
    const picture = pictureId(at("a.example/3.jpg?cid=77&key=0123456789abcdef"))
    expect(pictureId(at("a.example/3.jpg?cid=77&key=fedcba9876543210"))).toBe(picture)
    expect(pictureId(at("a.example/3.jpg?cid=78&key=0123456789abcdef"))).not.toBe(picture)
  })

  // Taken for the same, a page would show the translation of the other.
  it.each([
    "chapter=65a1f0c2b7d94e3f8a6b1c2d",
    "id=1735689600",
    "url=https%3A%2F%2Fa.example%2F9",
    "key=12",
  ])("tells two pictures apart by %s", (query) => {
    const picture = pictureId(at(`a.example/3.jpg?${query}`))
    expect(pictureId(at(`a.example/3.jpg?${query.slice(0, -1)}7`))).not.toBe(picture)
  })
})

describe("the pictures a site has loaded", () => {
  /** What the browser tells the observer: that these were loaded, by an `<img>` or otherwise. */
  let load: (...addresses: (string | [address: string, initiatorType: string])[]) => void
  /** How the pictures come out that are asked for by an `<img>` of ours, by the end of their address. */
  let sizes: Record<string, { width: number; height: number } | "missing" | "coming">
  let made: string[]

  function setUp() {
    sizes = {}
    made = []
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        constructor(callback: (list: { getEntries: () => unknown[] }) => void) {
          load = (...addresses) => {
            const entries = addresses.map((entry) => {
              const [address, initiatorType] = typeof entry === "string" ? [entry, "img"] : entry
              return { name: `https://${address}`, initiatorType }
            })
            callback({ getEntries: () => entries })
          }
        }
        observe() {}
        disconnect() {}
      },
    )
    vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (
      this: HTMLImageElement,
      address,
    ) {
      made.push(address)
      const size = Object.entries(sizes).find(([end]) => address.endsWith(end))?.[1]
      const { width, height } = typeof size === "object" ? size : { width: 0, height: 0 }
      Object.defineProperties(this, {
        complete: {
          get: () => sizes[Object.keys(sizes).find((end) => address.endsWith(end))!] !== "coming",
        },
        currentSrc: { value: address },
        naturalWidth: { value: width },
        naturalHeight: { value: height },
      })
    })
    const onCome = vi.fn<() => void>()
    const loaded = new LoadedPictures(onCome)
    loaded.watch()
    const beside = document.createElement("img")
    const next = (pages: number) =>
      loaded.after(at("a.example/3.jpg"), pages, beside, (image) => image.naturalWidth >= 500)
        ?.currentSrc ?? null
    return { loaded, onCome, next }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("has the next page's among them, once it is there", () => {
    const { next, onCome } = setUp()
    sizes = { "4.jpg?w=100": { width: 100, height: 150 }, "4.jpg": "coming" }
    load("a.example/3.jpg", "a.example/4.jpg?w=100", "a.example/4.jpg")
    expect(onCome).toHaveBeenCalledOnce()
    expect(next(1)).toBeNull()
    expect(next(2)).toBeNull()
    expect(made).toEqual(["https://a.example/4.jpg"])
    load("a.example/4.jpg")
    expect(onCome).toHaveBeenCalledOnce()
  })

  it("passes over a smaller one of the same page, and one that never came", () => {
    const { next } = setUp()
    sizes = {
      "4.jpg": { width: 800, height: 1200 },
      "4.jpg?w=100": { width: 100, height: 150 },
      "4.webp": "missing",
    }
    load("a.example/4.jpg", "a.example/4.webp", "a.example/4.jpg?w=100")
    expect(next(1)).toBe("https://a.example/4.jpg")
    expect(next(1)).toBe("https://a.example/4.jpg")
    // Each is asked of the browser once.
    expect(made).toHaveLength(3)
  })

  it("doesn't take what a script fetched for a picture, unless it is named like one", () => {
    const { next } = setUp()
    sizes = { "/4": { width: 800, height: 1200 }, "4.jpg": { width: 800, height: 1200 } }
    load(["a.example/4", "fetch"])
    expect(next(1)).toBeNull()
    load(["a.example/4.jpg", "fetch"])
    expect(next(1)).toBe("https://a.example/4.jpg")
  })

  it("forgets them as the reader leaves the site", () => {
    const { loaded, next } = setUp()
    sizes = { "4.jpg": { width: 800, height: 1200 } }
    load("a.example/4.jpg")
    loaded.stop()
    expect(next(1)).toBeNull()
  })
})
