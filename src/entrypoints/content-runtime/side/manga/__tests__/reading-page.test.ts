// @vitest-environment jsdom
import type { MangaPageElement } from "../page-geometry"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  isNextPageSize,
  isPageFile,
  isReadingSize,
  picturesForPages,
  withoutCovers,
} from "../reading-page"

/** Pictures in the page, each inside a link to `links[index]`, or in none for null. */
function pictures(...links: (string | null)[]) {
  document.body.replaceChildren()
  return new Set<MangaPageElement>(
    links.map((href) => {
      const image = document.createElement("img")
      if (href === null) {
        document.body.append(image)
      } else {
        const link = document.createElement("a")
        link.setAttribute("href", href)
        link.append(image)
        document.body.append(link)
      }
      return image
    }),
  )
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("isPageFile", () => {
  const page = { width: 1280, height: 1807 }
  it.each([
    ["a page of another scan", { width: 1000, height: 1422 }, true],
    ["a spread", { width: 2560, height: 1807 }, true],
    ["a spread made as wide as a page", { width: 1280, height: 903 }, true],
    ["a spread as wide as a page is high", { width: 1807, height: 1390 }, true],
    ["a thumbnail", { width: 350, height: 494 }, false],
    ["a preview half as large", { width: 640, height: 903 }, false],
    ["a banner", { width: 1280, height: 200 }, false],
    ["a small banner", { width: 728, height: 90 }, false],
  ])("tells %s", (_, size, expected) => {
    expect(isPageFile(size, page)).toBe(expected)
  })

  it("takes a page after a spread", () => {
    expect(isPageFile(page, { width: 2560, height: 1807 })).toBe(true)
  })
})

describe("withoutCovers", () => {
  it("takes the links to other series for covers, and leaves the chapter's pages", () => {
    const [first, second, ...covers] = pictures(null, null, "/series/1", "/series/2", "/series/3")
    const found = new Set([first!, second!, ...covers])
    expect(withoutCovers(found, () => true)).toEqual(new Set([first, second]))
  })

  it.each([
    ["of a one-page reader, linked to the next page or the last", ["/c1/2", "/c1/2", "/c1/0"]],
    ["linked to their own files", ["/img/1.jpg", "/img/2.PNG?w=0", "/img/3.webp"]],
    ["linked to the next page, the last, or a place in this one", ["/c1/2", "#p2", "/c1/0"]],
    ["linked to scripts", ["javascript:next()", "javascript:void(0)", "javascript:;"]],
  ])("keeps pages %s", (_, links) => {
    const pages = pictures(...links)
    expect(withoutCovers(pages, () => true)).toEqual(pages)
  })

  // Of the covers under a chapter only one is large enough to be found: the one the pointer is on.
  it.each([
    ["the pages are none", null],
    ["the pages are links too", "/c1/2"],
  ])("takes a link that isn't as large as a page for a cover, where %s", (_, link) => {
    const [page, small, cover] = pictures(link, null, "/series/1")
    const found = new Set([page!, small!, cover!])
    expect(withoutCovers(found, (picture) => picture === page)).toEqual(new Set([page, small]))
  })

  // Of the site itself, or its Discord: each would be counted as a page.
  it("takes a link as large as a page for a banner where the pages are none", () => {
    const [page, banner, other] = pictures(null, "/shop", "https://discord.example/invite")
    expect(withoutCovers(new Set([page!, banner!, other!]), () => true)).toEqual(new Set([page]))
  })

  it("keeps a last page that leads to the next chapter where the others are links too", () => {
    const pages = pictures("#p2", "#p3", "/c2")
    expect(withoutCovers(pages, () => true)).toEqual(pages)
  })

  it("keeps a linked page beside a picture that is no link, and too small for a page", () => {
    const [page, small] = pictures("/c1/2", null)
    const found = new Set([page!, small!])
    expect(withoutCovers(found, (picture) => picture === page)).toEqual(found)
  })
})

describe("isReadingSize", () => {
  it.each([
    // [picture, window]
    ["a page as high as the window", [420, 640], [1280, 700], true],
    ["a page of a strip", [690, 300], [2560, 1300], true],
    ["one of two pages side by side in a small window", [400, 520], [800, 760], true],
    // Half of a 16:10 screen, less 15 px.
    ["one of two pages beside a scroll bar", [376, 534], [768, 824], true],
    ["a banner in the place of one of them", [353, 225], [768, 824], false],
    ["a page on a phone", [390, 550], [390, 800], true],
    ["a series' cover", [320, 480], [1280, 789], false],
    ["a series' cover on a phone", [150, 220], [390, 800], false],
  ] as const)("%s: %s in %s is %s", (_, [width, height], [innerWidth, innerHeight], reading) => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(innerWidth)
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(innerHeight)
    const image = document.createElement("img")
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue({ width, height } as DOMRect)
    expect(isReadingSize(image)).toBe(reading)
  })
})

describe("isNextPageSize", () => {
  it.each([
    // [picture, the page before it]
    ["a page a little smaller", [370, 560], [400, 600], true],
    ["a page a little wider, and lower", [460, 560], [400, 600], true],
    ["a longer strip", [400, 3000], [400, 1200], true],
    ["a short strip of the same column", [400, 90], [400, 1200], true],
    ["one page after two side by side", [380, 500], [760, 500], true],
    ["a cover smaller than the page", [300, 450], [800, 1200], false],
    ["a cover higher than a strip", [300, 450], [720, 300], false],
    ["a cover as high as a strip", [300, 450], [720, 450], false],
    ["a cover half as wide as a page, and lower", [360, 480], [720, 1080], false],
  ] as const)("%s: %s after %s is %s", (_, [width, height], [pageWidth, pageHeight], is) => {
    expect(isNextPageSize({ width, height }, { width: pageWidth, height: pageHeight })).toBe(is)
  })
})

describe("picturesForPages", () => {
  const PAGE = { width: 800, height: 1200 }
  // Three pages of the allowance, and nine.
  const PIECE = { width: 704, height: 4400 }
  const STRIP = { width: 800, height: 20_608 }
  const LOADING = { width: 0, height: 0 }

  it.each([
    ["the next four pages of a chapter", [PAGE, PAGE, PAGE, PAGE, PAGE], PAGE, 4],
    ["those that are left", [PAGE, PAGE], PAGE, 2],
    ["two pieces that count three each", [PIECE, PIECE, PIECE], PIECE, 2],
    ["one long strip", [STRIP, STRIP, STRIP], STRIP, 1],
    ["a long strip after two pages, and no more", [PAGE, PAGE, STRIP, PAGE], PAGE, 3],
    [
      "four after a page while none is loaded",
      [LOADING, LOADING, LOADING, LOADING, LOADING],
      PAGE,
      4,
    ],
    ["one after a long strip while none is loaded", [LOADING, LOADING, LOADING], STRIP, 1],
    ["as many as the last one loaded tells", [PIECE, LOADING, LOADING], PAGE, 2],
    ["four with nothing to go by", [LOADING, LOADING, LOADING, LOADING, LOADING], LOADING, 4],
  ])("takes %s", (_, sizes, previous, taken) => {
    expect(picturesForPages(sizes, 4, previous)).toBe(taken)
  })

  it("takes none where no page is left to take", () => {
    expect(picturesForPages([STRIP, PAGE], 0, PAGE)).toBe(0)
  })
})
