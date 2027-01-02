import { afterEach, describe, expect, it, vi } from "vitest"
import { addressShapes, chapterAddress, shapesToKeep } from "../adapted-sites"

const shapes = (address: string) => addressShapes(`https://site.example${address}`)
const shape = (address: string) => shapes(address)[0]!

afterEach(() => {
  vi.restoreAllMocks()
})

describe("addressShapes", () => {
  it.each([
    ["other titles and chapters", "/read/one-title/12", "/read/another/3-5"],
    ["another page of a chapter", "/viewer?id=12&page=1", "/viewer?page=7&id=12"],
    ["another title where addresses begin with it", "/one-title/chapter-1", "/another/chapter-2"],
    ["a link that says where it was", "/read/one/1", "/read/two/2?utm_source=feed&fbclid=x"],
    ["a chapter with no word of its own", "/a-title-chapter-1/", "/another-title-chapter-20"],
    ["a reader that routes by the hash", "/#/read/one/1", "/#/read/two/2"],
  ])("is the same for %s", (_, one, other) => {
    expect(shape(one)).toBe(shape(other))
  })

  it.each([
    ["the title's own page", "/manga/one-title/chapter-1", "/manga/one-title"],
    ["a list beside the reader", "/en/comic/one/1", "/en/page/news/1"],
    ["a page that takes something else", "/viewer?id=12", "/viewer?q=12"],
    ["another view of a single-page app", "/#/read/one/1", "/#/series/one/1"],
  ])("differs for %s", (_, one, other) => {
    expect(shape(one)).not.toBe(shape(other))
  })

  it.each([
    ["/read/one/12", "/read/one/12/2"],
    ["/manga/one/chapter-1/", "/manga/one/chapter-1/p/2/"],
    ["/manga/one/c435/", "/manga/one/c435/2.html"],
    ["/read/one/12", "/read/one/12/page/3"],
    ["/#/read/one/12", "/#/read/one/12/2"],
  ])("knows a later page of the chapter at %s: %s", (chapter, page) => {
    expect(shape(page)).not.toBe(shape(chapter))
    expect(shapes(page)).toContain(shape(chapter))
  })

  it("names the site, and no title someone read there", () => {
    expect(shape("/read/one-title/12?id=5&page=3#p3")).toBe("site.example/read/*/*?id")
    expect(shape("/one-title/chapter-1")).toBe("site.example/*/*")
    expect(shape("/read/a/1")).not.toBe(addressShapes("https://m.site.example/read/a/1")[0])
  })

  it.each([
    ["/read/one/12/2", ["read/*/*/*", "read/*/*"]],
    ["/manga/one/c435/2.html", ["manga/*/*/*", "manga/*/*"]],
    ["/one-title/chapter-1/page/2?id=5", ["*/*/page/*?id", "*/*?id"]],
    ["/#/read/one/12/2", ["#read/*/*/*", "#read/*/*"]],
    // The number is the chapter, or may be: its title's own page isn't one.
    ["/read/one/12", ["read/*/*"]],
    ["/comic/5/12", ["comic/*/*"]],
    ["/read/some-group/one/3", ["read/*/*/*"]],
    ["/chapter-12/2", ["*/*"]],
  ])("keeps of %s: %j", (address, kept) => {
    expect(shapesToKeep(`https://site.example${address}`)).toEqual(
      kept.map((path) => `site.example/${path}`),
    )
  })

  // Where it threw, every page in Firefox lost the floating button.
  it("is read in a Firefox content script, which can't go through a URLSearchParams", () => {
    const parameters = URLSearchParams.prototype
    for (const method of ["keys", "values", "entries", Symbol.iterator] as const) {
      vi.spyOn(parameters, method as "keys").mockReturnValue({} as never)
    }
    expect(shape("/viewer?page=1&id=12&id=13")).toBe("site.example/viewer?id")
  })
})

describe("chapterAddress", () => {
  const chapter = (address: string) => chapterAddress(`https://site.example${address}`)

  it.each([
    ["/read/one/12", "/read/one/12/2"],
    ["/read/one/12", "/read/one/12/"],
    ["/read/one/12", "/read/one/12#3"],
    ["/read/one/12", "/read/one/12?page=3&utm_source=feed"],
    ["/manga/one/chapter-1/", "/manga/one/chapter-1/p/2/"],
    ["/viewer?id=12&volume=1", "/viewer?p=7&volume=1&id=12"],
    ["/#/read/one/12", "/#/read/one/12/2"],
    ["/view/444501/i:0", "/view/444501/i:5"],
  ])("is the same at %s and at its page %s", (one, other) => {
    expect(chapter(one)).toBe(chapter(other))
  })

  it.each([
    ["/read/one/12", "/read/one/13"],
    ["/comic/5/12", "/comic/5/13"],
    ["/viewer?id=12", "/viewer?id=13"],
    ["/#/read/one/12", "/#/read/one/13"],
    ["/view/444501/i:0", "/view/444502/i:0"],
  ])("differs for %s and the next chapter %s", (one, other) => {
    expect(chapter(one)).not.toBe(chapter(other))
  })
})
