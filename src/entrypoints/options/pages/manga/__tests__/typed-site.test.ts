import { describe, expect, it } from "vitest"
import { getUserSitePatternError, urlMatchesPattern } from "@/utils/url-pattern"
import { MANGA_SITES } from "../site-table"
import { typedSitePattern } from "../typed-site"

describe("typedSitePattern", () => {
  const page = "https://www.pixiv.net/artworks/129003355"

  it.each([
    "pixiv.net",
    " www.pixiv.net ",
    "https://www.pixiv.net/artworks/1?from=home",
    "*.pixiv.net",
    "pixiv.net.",
    "pixiv。net",
  ])("covers the whole site for %s", (typed) => {
    expect(typedSitePattern(typed)).toBe("*.pixiv.net")
    expect(urlMatchesPattern(page, "*.pixiv.net")).toBe(true)
  })

  it.each([
    ["localhost:25600", "*.localhost"],
    ["http://nas/library", "*.nas"],
    ["192.168.1.5", "*.192.168.1.5"],
  ])("takes %s, a server of the reader's own", (typed, pattern) => {
    expect(typedSitePattern(typed)).toBe(pattern)
  })

  // The page of supported sites, beside this list, has the sites by name.
  it("is nothing for a site's name, nor for an address without its ending", () => {
    const names = Object.values(MANGA_SITES).flatMap((sites) => sites.map(([name]) => name ?? ""))
    const taken = names.filter((name) => name && !name.includes(".") && typedSitePattern(name))
    expect(taken).toEqual([])
    expect(["www.mangago", "www.com"].map(typedSitePattern)).toEqual([null, null])
  })

  it("leaves a pattern as typed", () => {
    expect(typedSitePattern("pixiv.net/artworks/*")).toBe("pixiv.net/artworks/*")
  })

  it.each([
    ["", "empty"],
    ["chrome://extensions", "unsupported"],
    ["*pixiv.net", "gluedWildcard"],
  ])("leaves %j for the list to turn down", (typed, error) => {
    expect(getUserSitePatternError(typedSitePattern(typed)!)).toBe(error)
  })
})
