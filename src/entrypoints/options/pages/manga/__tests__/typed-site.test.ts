import { describe, expect, it } from "vitest"
import { getUserSitePatternError, urlMatchesPattern } from "@/utils/url-pattern"
import { typedSitePattern } from "../typed-site"

describe("typedSitePattern", () => {
  const page = "https://www.pixiv.net/artworks/129003355"

  it.each([
    "pixiv.net",
    " www.pixiv.net ",
    "https://www.pixiv.net/artworks/1?from=home",
    "*.pixiv.net",
  ])("covers the whole site for %s", (typed) => {
    expect(typedSitePattern(typed)).toBe("*.pixiv.net")
    expect(urlMatchesPattern(page, typedSitePattern(typed))).toBe(true)
  })

  it("leaves a pattern as typed", () => {
    expect(typedSitePattern("pixiv.net/artworks/*")).toBe("pixiv.net/artworks/*")
  })

  it.each([
    ["", "empty"],
    ["chrome://extensions", "unsupported"],
    ["*pixiv.net", "gluedWildcard"],
  ])("leaves %j for the list to turn down", (typed, error) => {
    expect(getUserSitePatternError(typedSitePattern(typed))).toBe(error)
  })
})
