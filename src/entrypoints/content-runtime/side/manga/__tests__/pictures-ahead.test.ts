// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { areAlike, LoadedPictures, pagesAfter, pictureId } from "../pictures-ahead"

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

describe("the addresses of two pictures", () => {
  const PAGE = "i1.example/c1/Zm9v/1.webp?w=800&v=2"

  it.each([
    ["one in a folder of its own", "i1.example/c1/YmFy/3.webp?w=800&v=2", true],
    ["one on another of a site's numbered servers", "i2.example/c1/Zm9v/2.webp?w=800&v=2", true],
    ["one of another size", "i1.example/c1/Zm9v/2.webp?w=640&v=2", true],
    ["one of another site", "b.example/c1/YmFy/3.webp?w=800&v=2", false],
    ["one of another depth", "i1.example/c1/3.webp?w=800&v=2", false],
    ["one of another type", "i1.example/c1/YmFy/3.gif?w=800&v=2", false],
    ["one with other parameters", "i1.example/c1/YmFy/3.webp?w=800", false],
  ])("are made alike or not: %s", (_, other, alike) => {
    expect(areAlike(at(PAGE), at(other))).toBe(alike)
  })

  it("aren't alike where one has none", () => {
    expect(areAlike("blob:https://a.example/1", "blob:https://a.example/1")).toBe(false)
  })

  // A content script there can go through the parameters, but not through their names alone.
  it("can be told in Firefox too", () => {
    vi.spyOn(URLSearchParams.prototype, "keys").mockReturnValue({} as never)
    expect(areAlike(at(PAGE), at(PAGE))).toBe(true)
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
      loaded.after(at("a.example/3.jpg"), pages, beside, (_, { width }) => width >= 500)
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

// A pass over the pictures asks for a file, and once that is there the next pass begins.
describe("looking for the next pages among many files", () => {
  /** Far more than any search may load. One without an end stops here, and the test with it. */
  const ENDLESS = 2_000
  const SMALL = 100
  const PAGE = 800
  const MISSING = 0

  let made: string[]
  let coming: (() => void)[]

  /**
   * `widthOf` a file, by its name. The browser has a `cached` one as soon as it is asked for.
   */
  function setUp({
    widthOf,
    fits = (width) => width >= PAGE,
    cached = false,
  }: {
    widthOf: (name: string) => number
    fits?: (width: number) => boolean
    cached?: boolean
  }) {
    made = []
    coming = []
    let hear: (list: { getEntries: () => unknown[] }) => void = () => {}
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        constructor(callback: typeof hear) {
          hear = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    const nameIn = (address: string) => address.slice("https://a.example/".length)
    vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (
      this: HTMLImageElement,
      address,
    ) {
      const name = nameIn(address)
      made.push(name)
      let complete = cached
      const size = { get: () => (complete ? widthOf(name) : 0) }
      Object.defineProperties(this, {
        complete: { get: () => complete },
        currentSrc: { value: address },
        naturalWidth: size,
        naturalHeight: size,
      })
      if (made.length >= ENDLESS) return
      coming.push(() => {
        complete = true
        this.dispatchEvent(new Event(widthOf(name) === MISSING ? "error" : "load"))
      })
    })
    const beside = document.createElement("img")
    let shown = "1-7.png"
    let found: (string | null)[] = []
    const pass = vi.fn<() => void>(() => {
      found = [1, 2, 3, 4].map((pages) => {
        const image = loaded.after(at(`a.example/${shown}`), pages, beside, (_, { width }) =>
          fits(width),
        )
        return image && nameIn(image.currentSrc)
      })
    })
    const loaded = new LoadedPictures(pass)
    loaded.watch()
    /** Everything that was asked for comes, and what is asked for then. */
    const settle = () => {
      while (coming.length > 0) coming.shift()!()
      return found
    }
    return {
      loaded,
      pass,
      hearOf: (names: string[]) =>
        hear({
          getEntries: () =>
            names.map((name) => ({ name: `https://a.example/${name}`, initiatorType: "img" })),
        }),
      settle,
      /** The reader turns to another page. */
      turnTo: (name: string) => {
        shown = name
        pass()
        return settle()
      },
    }
  }

  const files = (chapter: number, count: number) =>
    Array.from({ length: count }, (_, index) => `${chapter}-${index}.png`)
  const timesMade = () => Math.max(...made.map((name) => made.filter((one) => one === name).length))

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const reasons = {
    "are too small": { widthOf: () => SMALL },
    "never came": { widthOf: () => MISSING, fits: () => true },
    "are on the page already": { widthOf: () => PAGE, fits: () => false },
    "are too small, and at hand": { widthOf: () => SMALL, cached: true },
  }

  describe.each(Object.entries(reasons))("that %s", (_, site) => {
    it.each([
      [24, 24],
      [25, 24],
      [400, 24],
    ])("loads of %i for one page no more than %i, once each", (count, most) => {
      const { hearOf, settle } = setUp(site)
      hearOf(files(2, count))
      expect(settle()).toEqual([null, null, null, null])
      expect(made).toHaveLength(most)
      expect(timesMade()).toBe(1)
    })

    it("loads none again for all four pages, however the reader turns", () => {
      const { hearOf, settle, turnTo } = setUp(site)
      hearOf([2, 3, 4, 5].flatMap((chapter) => files(chapter, 100)))
      settle()
      expect(made).toHaveLength(4 * 24)
      for (const page of ["1-8.png", "1-7.png", "1-9.png", "1-7.png"]) turnTo(page)
      expect(made).toHaveLength(4 * 24)
      expect(timesMade()).toBe(1)
    })
  })

  it("finds the next pages among them, and keeps them at hand", () => {
    const pages = ["1-8.png", "1-9.png", "1-10.png", "1-11.png"]
    const { hearOf, settle, turnTo } = setUp({
      widthOf: (name) => (name.startsWith("1-") ? PAGE : SMALL),
    })
    // They are the first the site loaded.
    hearOf([...pages, ...[2, 3, 4, 5].flatMap((chapter) => files(chapter, 100))])
    expect(settle()).toEqual(pages)
    expect(made.toSorted()).toEqual(pages.toSorted())
    expect(turnTo("1-8.png")).toEqual([...pages.slice(1), null])
    expect(turnTo("1-7.png")).toEqual(pages)
    expect(timesMade()).toBe(1)
  })

  it("takes the chapter's own page for the next one, and of its files the one loaded last", () => {
    const { hearOf, settle } = setUp({ widthOf: () => PAGE })
    hearOf(["1-8.png?a", "1-8.png?b", "2-7.png", "2-1.png"])
    expect(settle()[0]).toBe("1-8.png?b")
  })

  describe.each<[string, (chapter: number, page: number) => string]>([
    ["before", (chapter, page) => `${chapter}-${page}.png`],
    ["after", (chapter, page) => `${page}-${chapter}.png`],
  ])("whose names have the chapter %s the page", (_place, name) => {
    const pages = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

    it.each([
      [2, 3],
      [3, 2],
    ])("stays in the chapter, be it %i, then %i, or the first again", (first, second) => {
      const { hearOf, turnTo } = setUp({ widthOf: () => PAGE })
      const read = (chapter: number) =>
        pages.map((page) => turnTo(name(chapter, page))[0]).slice(0, -1)
      const nextIn = (chapter: number) => pages.slice(1).map((page) => name(chapter, page))
      turnTo(name(first, 1))
      hearOf(pages.map((page) => name(first, page)))
      expect(read(first)).toEqual(nextIn(first))
      hearOf(pages.map((page) => name(second, page)))
      expect(read(second)).toEqual(nextIn(second))
      expect(read(first)).toEqual(nextIn(first))
    })

    it("finds the next page before hundreds of small files that came later", () => {
      const { hearOf, turnTo } = setUp({
        widthOf: (file) => (pages.some((page) => file === name(1, page)) ? PAGE : SMALL),
      })
      turnTo(name(1, 1))
      hearOf(pages.map((page) => name(1, page)))
      turnTo(name(1, 2))
      const upTo30 = Array.from({ length: 30 }, (_, index) => index + 1)
      hearOf(upTo30.flatMap((page) => upTo30.map((chapter) => name(chapter + 1, page))))
      expect(turnTo(name(1, 3))).toEqual([4, 5, 6, 7].map((page) => name(1, page)))
    })
  })

  it("doesn't go by the turns in one folder when it is in another", () => {
    const { hearOf, turnTo } = setUp({ widthOf: () => PAGE })
    turnTo("a/1-2.png")
    turnTo("a/2-2.png")
    turnTo("b/1-1.png")
    hearOf(["b/1-2.png", "b/2-1.png"])
    expect(turnTo("b/1-1.png")[0]).toBe("b/1-2.png")
  })

  it("doesn't let go of a page for files that are none", () => {
    const { hearOf, settle } = setUp({
      widthOf: (name) => (name === "1-8.png" ? PAGE : SMALL),
      cached: true,
    })
    hearOf([...[3, 4, 5].flatMap((chapter) => files(chapter, 100)), "1-8.png"])
    expect(settle()).toEqual(["1-8.png", null, null, null])
    expect(made.filter((name) => name === "1-8.png")).toHaveLength(1)
  })

  it("holds no more than the last pages of a long chapter", () => {
    const pages = files(1, 60)
    const { hearOf, turnTo } = setUp({ widthOf: () => PAGE })
    hearOf(pages)
    for (const page of pages) turnTo(page)
    expect(timesMade()).toBe(1)
    // Those that were let go of are loaded again, once.
    const before = made.length
    expect(turnTo("1-0.png")).toEqual(pages.slice(1, 5))
    expect(made.slice(before).toSorted()).toEqual(pages.slice(1, 5).toSorted())
    turnTo("1-0.png")
    expect(made).toHaveLength(before + 4)
  })

  it("holds those in use, however long ago they were loaded", () => {
    const pages = files(1, 60)
    const { hearOf, turnTo } = setUp({ widthOf: (name) => (name.endsWith("?s") ? SMALL : PAGE) })
    turnTo("1-0.png")
    hearOf(pages)
    for (const page of pages.slice(0, 24)) turnTo(page)
    // Of the 24 it holds, the first four.
    expect(turnTo("1-3.png")).toEqual(pages.slice(4, 8))
    const before = made.length
    hearOf(["1-7.png?s"])
    expect(turnTo("1-3.png")).toEqual(pages.slice(4, 8))
    expect(made.slice(before)).toEqual(["1-7.png?s"])
  })

  it("gives up on a page that is let go of and can't be loaded again", () => {
    const pages = files(1, 60)
    let isGone = false
    const { hearOf, turnTo } = setUp({ widthOf: () => (isGone ? MISSING : PAGE) })
    hearOf(pages)
    for (const page of pages) turnTo(page)
    isGone = true
    expect(turnTo("1-0.png")).toEqual([null, null, null, null])
    const before = made.length
    turnTo("1-0.png")
    expect(made).toHaveLength(before)
  })

  it("tries a page again that never came, once the reader is back on the site", () => {
    let isGone = true
    const { loaded, hearOf, settle } = setUp({ widthOf: () => (isGone ? MISSING : PAGE) })
    hearOf(["1-8.png"])
    expect(settle()).toEqual([null, null, null, null])
    isGone = false
    loaded.stop()
    loaded.watch()
    hearOf(["1-8.png"])
    expect(settle()).toEqual(["1-8.png", null, null, null])
  })

  it("is over as the reader leaves the site, whatever is still to come", () => {
    const { loaded, hearOf, settle, pass } = setUp({ widthOf: () => SMALL })
    hearOf([2, 3, 4, 5].flatMap((chapter) => files(chapter, 100)))
    expect(coming).toHaveLength(4)
    pass.mockClear()
    loaded.stop()
    // Also when they come to another chapter right away.
    loaded.watch()
    settle()
    expect(pass).not.toHaveBeenCalled()
    expect(made).toHaveLength(4)

    hearOf(files(2, 100))
    settle()
    expect(made).toHaveLength(4 + 24)
  })
})

// GlobalComix names its files with hashes, and asks for the next five.
describe("the pictures of a site that asks for its pages in their order", () => {
  const PAGE = { width: 1000, height: 1500 }
  const fileOf = (page: string, file = "desktop.webp") =>
    `https://cdn.example/r/book/p/${page}/${file}`

  function setUp({ loadsInOrder = true } = {}) {
    let hear: (list: { getEntries: () => object[] }) => void = () => {}
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        constructor(callback: typeof hear) {
          hear = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    /** What still comes of the pictures of our own. */
    const coming: (() => void)[] = []
    const made: string[] = []
    const policies: string[] = []
    vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (
      this: HTMLImageElement,
      address,
    ) {
      made.push(address)
      policies.push(this.referrerPolicy)
      let complete = false
      const side = (length: number) => ({ get: () => (complete ? length : 0) })
      const isSmall = address.includes("small")
      Object.defineProperties(this, {
        complete: { get: () => complete },
        currentSrc: { value: address },
        naturalWidth: side(isSmall ? 100 : PAGE.width),
        naturalHeight: side(isSmall ? 150 : PAGE.height),
      })
      coming.push(() => {
        complete = true
        this.dispatchEvent(new Event("load"))
      })
    })
    let now = 0
    vi.spyOn(performance, "now").mockImplementation(() => now)
    const onCome = vi.fn<() => void>()
    const loaded = new LoadedPictures(onCome)
    loaded.watch(loadsInOrder)
    const beside = document.createElement("img")
    const keysOf = (pages: string) => pages.split("+").map((page) => `img:${fileOf(page)}`)
    const come = (pages: string) => {
      for (const key of keysOf(pages)) loaded.pass(key)
    }
    /** `pages`: those on screen, which the reader came to. */
    const look = (pages: string, count: number) => {
      const keys = keysOf(pages)
      come(pages)
      return loaded
        .inOrder(keys, count, beside, (_, size) => size.width === PAGE.width)
        .map((image) => image.currentSrc)
    }
    return {
      onCome,
      beside,
      made,
      /** By which policy each of those is asked for. */
      policies,
      look,
      /** The reader comes to these, a moment after the site asked for what it did last. */
      come,
      /** The site asks for these, each at a time of its own, or at the same one. */
      ask: (startTime: number, ...addresses: string[]) => {
        now = Math.max(now, startTime + 50)
        const entries = addresses.map((name) => ({ name, initiatorType: "img", startTime }))
        hear({ getEntries: () => entries })
      },
      /** The pages after those, once all that is looked at has come. */
      after: (pages: string, count = 4) => {
        for (;;) {
          const found = look(pages, count)
          if (coming.length === 0) return found.map((address) => address.split("/").at(-2))
          for (const arrive of coming.splice(0)) arrive()
        }
      },
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("are its next pages in the order it asked for them", () => {
    const { ask, after } = setUp()
    ask(100, fileOf("f3"))
    // Told of as they come, and not as they were asked for.
    ask(140, fileOf("0a"))
    ask(120, fileOf("c7"))
    ask(130, fileOf("41"))
    ask(150, fileOf("9e"))
    ask(160, fileOf("b2"))
    expect(after("f3")).toEqual(["c7", "41", "0a", "9e"])
    expect(after("c7")).toEqual(["41", "0a", "9e", "b2"])
    expect(after("41", 2)).toEqual(["0a", "9e"])
  })

  it("are none that the reader passed, of those it asked for at one moment", () => {
    const { ask, after } = setUp()
    ask(100, fileOf("f3"))
    ask(120, fileOf("c7"), fileOf("0a"), fileOf("41"))
    expect(after("f3")).toEqual(["c7", "0a", "41"])
    expect(after("c7")).toEqual(["0a", "41"])
    expect(after("0a")).toEqual(["41"])
    expect(after("41")).toEqual([])
  })

  it("come after both of two side by side, whichever it asked for first", () => {
    const { ask, after } = setUp()
    ask(100, fileOf("f3"), fileOf("c7"))
    ask(120, fileOf("0a"))
    ask(130, fileOf("41"))
    ask(140, fileOf("9e"))
    expect(after("c7+f3")).toEqual(["0a", "41", "9e"])
    expect(after("41+0a")).toEqual(["9e"])
    expect(after("0a+41")).toEqual(["9e"])
  })

  // As globalcomix.com does: for a page that the reader jumps to with those beside it, and then for
  // one more a turn.
  describe("where the reader jumps far ahead", () => {
    /** At page 1 of a chapter, the first five pages of which are there. */
    function open() {
      const site = setUp()
      site.ask(100, ...["p1", "p2", "p3", "p4", "p5"].map((page) => fileOf(page)))
      site.come("p1")
      return site
    }

    it("are none that it had asked for before", () => {
      const { ask, after } = open()
      ask(5_000, fileOf("p30"), fileOf("p31"), fileOf("p32"))
      expect(after("p30")).toEqual(["p31", "p32"])
    })

    it.each([
      ["at once", []],
      ["after they read on there", ["p31", "p32"]],
    ])("are those at the first place as they come back %s", (_, turnedTo) => {
      const { ask, after, come } = open()
      ask(5_000, fileOf("p29"), fileOf("p31"), fileOf("p32"))
      ask(5_012, fileOf("p30"))
      come("p30")
      for (const [index, page] of turnedTo.entries()) {
        ask(6_000 + index * 1_000, fileOf(`p${33 + index}`))
        come(page)
      }
      expect(after("p1")).toEqual(["p2", "p3", "p4", "p5"])
      for (const index of [2, 3, 4]) {
        ask(9_000 + index * 1_000, fileOf(`p${index + 4}`))
        const next = Array.from({ length: 4 }, (_page, step) => `p${index + 1 + step}`)
        expect(after(`p${index}`)).toEqual(next)
      }
    })

    it("are none beside the page they jump to, be they asked for after it", () => {
      const { ask, after, come } = open()
      ask(5_000, fileOf("p30"))
      come("p30")
      ask(5_060, fileOf("p31"), fileOf("p32"))
      ask(9_000, fileOf("p6"))
      expect(after("p2")).toEqual(["p3", "p4", "p5", "p6"])
    })

    it("are also those it asks for as they come back to a page further on", () => {
      const { ask, after, come } = open()
      come("p2")
      ask(5_000, fileOf("p30"), fileOf("p31"), fileOf("p32"))
      come("p30")
      ask(8_000, fileOf("p6"), fileOf("p7"))
      expect(after("p3")).toEqual(["p4", "p5", "p6", "p7"])
    })

    it("are those at each place as they go to and fro", () => {
      const { ask, after, come } = open()
      ask(5_000, fileOf("p30"), fileOf("p31"))
      come("p30")
      ask(8_000, fileOf("p6"))
      come("p2")
      ask(9_000, fileOf("p60"), fileOf("p61"))
      come("p60")
      ask(12_000, fileOf("p7"))
      come("p30")
      expect(after("p3")).toEqual(["p4", "p5", "p6", "p7"])
    })

    it("are the last ones too as they turn back from the chapter's end", () => {
      const { ask, after, come } = open()
      for (const index of [2, 3]) {
        ask(index * 1_000, fileOf(`p${index + 4}`))
        come(`p${index}`)
      }
      for (const index of [4, 5, 6, 7]) come(`p${index}`)
      expect(after("p5")).toEqual(["p6", "p7"])
    })

    // Too fast for each page to be noticed, it asks for one more with every turn.
    it("are those after a page they turned past, where they turned too far", () => {
      const { ask, after, come } = open()
      for (let index = 2; index <= 9; index++) {
        ask(5_000 + index * 150, fileOf(`p${index + 4}`))
        if (index === 9) come("p9")
      }
      expect(after("p7")).toEqual(["p8", "p9", "p10", "p11"])
      expect(after("p8")).toEqual(["p9", "p10", "p11", "p12"])
    })
  })

  it("are asked for the first time where Safari lists ours too", () => {
    const { ask, after } = setUp()
    ask(100, fileOf("f3"))
    ask(120, fileOf("c7"))
    ask(130, fileOf("0a"))
    ask(500, fileOf("c7"))
    expect(after("f3")).toEqual(["c7", "0a"])
  })

  it("are of the same kind as the page, and as large", () => {
    const { ask, after, made } = setUp()
    ask(100, fileOf("f3"))
    ask(110, fileOf("c7", "thumb.webp"), "https://cdn.example/r/other/p/c7/desktop.webp")
    ask(
      115,
      "https://ads.example/r/book/p/c7/desktop.webp",
      "https://cdn.example/r/book/cover.webp",
    )
    ask(120, fileOf("small"))
    ask(130, fileOf("0a"))
    expect(after("f3")).toEqual(["0a"])
    // None of the others is looked at, and the small one is once.
    after("f3")
    expect(made).toEqual([fileOf("small"), fileOf("0a")])
  })

  it("are asked for by the policy written on the page, be it an old name for one", () => {
    const { ask, look, beside, policies } = setUp()
    beside.setAttribute("referrerpolicy", "always")
    ask(100, fileOf("f3"))
    ask(120, fileOf("c7"))
    look("f3", 4)
    expect(policies).toEqual(["always"])
  })

  it("are none where the page itself wasn't asked for, as in Firefox one it has at hand", () => {
    const { ask, after } = setUp()
    ask(120, fileOf("c7"))
    expect(after("f3")).toEqual([])
  })

  it("wait for one that is still to come, and are told of as it does", () => {
    const { ask, look, made, onCome } = setUp()
    ask(100, fileOf("f3"))
    ask(120, fileOf("c7"))
    ask(130, fileOf("0a"))
    expect(onCome).toHaveBeenCalledTimes(3)
    expect(look("f3", 4)).toEqual([])
    // None after it goes first.
    expect(made).toEqual([fileOf("c7")])
  })

  // Another site's files without numbers tell nothing.
  it("are no news on a site that has no such order", () => {
    const { ask, onCome } = setUp({ loadsInOrder: false })
    ask(100, fileOf("f3"))
    expect(onCome).not.toHaveBeenCalled()
  })
})
