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

// GlobalComix names its files with hashes, and gets the list of them from its own server. Around the page
// that the reader opens it loads the two before and the next five, all at one moment.
describe("the pictures of a site that has a list of its pages", () => {
  const PAGE = { width: 1000, height: 1500 }
  const fileOf = (page: string, file = "desktop.webp") =>
    `https://cdn.example/r/book/p/${page}/${file}`
  const listOf = (book: string) => `https://api.example/pages/${book}?v=2`
  const pagesFrom = (first: number, last: number) =>
    Array.from({ length: last - first + 1 }, (_, index) => `x${first + index}`)
  const answerWith = (pages: string[]) =>
    JSON.stringify({
      results: {
        id: 7,
        title: "A book",
        file: "{page}/desktop.webp",
        keys: Object.fromEntries(pages.map((page, index) => [index + 1, page])),
      },
    })

  function setUp({ pageList = "api.example/pages/" }: { pageList?: string | null } = {}) {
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
    /** What the browser has a copy of, by address. */
    const copies = new Map([[listOf("book"), answerWith(pagesFrom(1, 40))]])
    const fetched = vi.fn<(address: string, init: RequestInit) => Promise<Response>>(
      async (address) => new Response(copies.get(address)),
    )
    vi.stubGlobal("fetch", fetched)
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
    const onCome = vi.fn<() => void>()
    const loaded = new LoadedPictures(onCome)
    loaded.watch(pageList)
    const beside = document.createElement("img")
    /** `pages`: those on screen. */
    const look = (pages: string, count = 4) =>
      loaded
        .listedAfter(
          pages.split("+").map((page) => `img:${fileOf(page)}`),
          count,
          beside,
          (_, size) => size.width === PAGE.width,
        )
        .map((image) => image.currentSrc.split("/").at(-2))
    const load = (...addresses: string[]) => {
      hear({ getEntries: () => addresses.map((name) => ({ name, initiatorType: "img" })) })
    }
    const settle = () => new Promise((resolve) => setTimeout(resolve))
    return {
      loaded,
      onCome,
      beside,
      copies,
      fetched,
      made,
      /** By which policy each of those is asked for. */
      policies,
      look,
      settle,
      /** The site gets these, at one moment. */
      load,
      loadPages: (...pages: string[]) => load(...pages.map((page) => fileOf(page))),
      /** The site gets the list of a book. */
      getList: (book = "book") =>
        hear({ getEntries: () => [{ name: listOf(book), initiatorType: "xmlhttprequest" }] }),
      /** The pages after those, once all that is looked at has come. */
      after: async (pages: string, count = 4) => {
        look(pages, count)
        await settle()
        for (;;) {
          const found = look(pages, count)
          if (coming.length === 0) return found
          for (const arrive of coming.splice(0)) arrive()
        }
      },
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.each([
    [
      "opens the chapter in the middle",
      "x10",
      ["x10", "x13", "x8", "x9", "x11", "x15", "x12", "x14"],
    ],
    ["comes to a page that is loaded after them", "x10", ["x12", "x11", "x9", "x14", "x13", "x10"]],
    ["comes back from far ahead", "x10", [...pagesFrom(8, 13), ...pagesFrom(28, 35), "x14"]],
  ])("are the next ones in that list as the reader %s", async (_, page, loaded) => {
    const { getList, loadPages, after } = setUp()
    getList()
    loadPages(...loaded)
    expect(await after(page)).toEqual(["x11", "x12", "x13", "x14"])
  })

  it("come after both of two side by side, whichever is first in the document", async () => {
    const { getList, loadPages, after } = setUp()
    getList()
    loadPages(...pagesFrom(1, 8))
    expect(await after("x3+x4")).toEqual(["x5", "x6", "x7", "x8"])
    expect(await after("x4+x3")).toEqual(["x5", "x6", "x7", "x8"])
  })

  it("are none before the list is read, which it tells of", async () => {
    const { getList, loadPages, look, settle, onCome, made } = setUp()
    getList()
    loadPages(...pagesFrom(1, 6))
    onCome.mockClear()
    expect(look("x1")).toEqual([])
    expect(made).toEqual([])
    await settle()
    expect(onCome).toHaveBeenCalledTimes(1)
    look("x1")
    expect(made).toEqual([fileOf("x2")])
  })

  it("go by the browser's copy of the list, read once as the site had asked for it", async () => {
    const { getList, loadPages, look, after, fetched } = setUp()
    getList()
    loadPages(...pagesFrom(1, 6))
    look("x1")
    await after("x1")
    // The browser tells of our own request as of the site's.
    getList()
    await after("x2")
    expect(fetched.mock.calls).toEqual([
      [listOf("book"), expect.objectContaining({ cache: "force-cache", credentials: "include" })],
    ])
  })

  it("go by the list of the book that the page is in", async () => {
    const { getList, load, loadPages, after, copies } = setUp()
    getList()
    loadPages(...pagesFrom(1, 6))
    expect(await after("x1")).toEqual(["x2", "x3", "x4", "x5"])
    copies.set(listOf("next"), answerWith(["y1", "y2", "y3"]))
    getList("next")
    load(...["y3", "y1", "y2"].map((page) => fileOf(page)))
    expect(await after("y1")).toEqual(["y2", "y3"])
    expect(await after("x1")).toEqual(["x2", "x3", "x4", "x5"])
  })

  it.each([
    ["the site refuses it", async () => new Response("no client", { status: 400 })],
    ["it never comes", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("are none where %s, and it isn't asked for again", async (_, answer) => {
    const { getList, loadPages, after, fetched } = setUp()
    fetched.mockImplementation(answer)
    getList()
    loadPages(...pagesFrom(1, 6))
    expect(await after("x1")).toEqual([])
    expect(await after("x1")).toEqual([])
    expect(fetched).toHaveBeenCalledTimes(1)
  })

  it("are none in Safari, which keeps no copy and would ask the site again", async () => {
    vi.stubEnv("BROWSER", "safari")
    const { getList, loadPages, after, fetched } = setUp()
    getList()
    loadPages(...pagesFrom(1, 6))
    expect(await after("x1")).toEqual([])
    expect(fetched).not.toHaveBeenCalled()
  })

  it("are of the same kind as the page, and as large", async () => {
    const { getList, load, loadPages, after, made, copies } = setUp()
    copies.set(listOf("book"), answerWith(["x1", "x2", "small", "x3"]))
    getList()
    load(fileOf("x2", "thumb.webp"), "https://cdn.example/r/other/p/x2/desktop.webp")
    load("https://ads.example/r/book/p/x2/desktop.webp", "https://cdn.example/r/book/cover.webp")
    load(fileOf("x2", "desktop.webp/large.webp"))
    loadPages("x1", "x3", "small")
    expect(await after("x1")).toEqual(["x3"])
    // None of the others is looked at, and the small one is once.
    await after("x1")
    expect(made).toEqual([fileOf("small"), fileOf("x3")])
  })

  it("are asked for by the policy written on the page, be it an old name for one", async () => {
    const { getList, loadPages, after, beside, policies } = setUp()
    beside.setAttribute("referrerpolicy", "always")
    getList()
    loadPages("x1", "x2")
    await after("x1")
    expect(policies).toEqual(["always"])
  })

  it("wait for one that is still to come, and are told of as it does", async () => {
    const { getList, loadPages, look, settle, made, onCome } = setUp()
    getList()
    for (const page of ["x1", "x2", "x3"]) loadPages(page)
    expect(onCome).toHaveBeenCalledTimes(3)
    look("x1")
    await settle()
    expect(look("x1")).toEqual([])
    // None after it goes first.
    expect(made).toEqual([fileOf("x2")])
  })

  // Another site's files without numbers tell nothing.
  it("are no news on a site that has no such list", () => {
    const { getList, loadPages, onCome } = setUp({ pageList: null })
    getList()
    loadPages("x1")
    expect(onCome).not.toHaveBeenCalled()
  })
})
