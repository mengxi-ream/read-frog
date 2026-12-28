// @vitest-environment jsdom
import type { MangaPageElement } from "../page-geometry"
import { afterEach, describe, expect, it, vi } from "vitest"
import { isReadingSize, withoutCovers } from "../reading-page"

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
  it("takes a link that isn't as large as a page for a cover, also on its own", () => {
    const [page, small, cover] = pictures(null, null, "/series/1")
    const found = new Set([page!, small!, cover!])
    expect(withoutCovers(found, (picture) => picture === page)).toEqual(new Set([page, small]))
  })
})

describe("isReadingSize", () => {
  it.each([
    // [picture, window]
    ["a page as high as the window", [420, 640], [1280, 700], true],
    ["a page of a strip", [690, 300], [2560, 1300], true],
    ["one of two pages side by side in a small window", [400, 520], [800, 760], true],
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
