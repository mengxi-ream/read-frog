// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { refererFor } from "../referrer"

const ORIGIN = window.location.origin
const PAGE = `${ORIGIN}/c/21?book=7&token=abc`
const OWN = `${ORIGIN}/img/1.jpg`
const OTHER = "https://img.pictures.example/1.jpg"

describe("the Referer a page's picture is asked for with", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/c/21?book=7&token=abc#page=4")
  })
  afterEach(() => {
    document.head.replaceChildren()
    window.history.replaceState(null, "", "/")
  })

  it("tells another site's host where the reader is, but not what they read", () => {
    expect(refererFor(OTHER)).toBe(`${ORIGIN}/`)
    // Its own host knows, as it served the page; the fragment stays with the browser.
    expect(refererFor(OWN)).toBe(PAGE)
  })

  it.each([
    ["no-referrer", "", ""],
    ["same-origin", PAGE, ""],
    ["origin", `${ORIGIN}/`, `${ORIGIN}/`],
    ["strict-origin", `${ORIGIN}/`, `${ORIGIN}/`],
    ["origin-when-cross-origin", PAGE, `${ORIGIN}/`],
    ["unsafe-url", PAGE, `${ORIGIN}/`],
  ])("goes by the policy %s, of the picture or the page", (policy, own, other) => {
    const image = document.createElement("img")
    image.referrerPolicy = policy
    expect([refererFor(OWN, image), refererFor(OTHER, image)]).toEqual([own, other])

    document.head.innerHTML = `<meta name="Referrer" content="${policy}">`
    expect([refererFor(OWN), refererFor(OTHER)]).toEqual([own, other])
  })

  it("is none from a local page", () => {
    vi.stubGlobal("location", new URL("file:///Users/ada/page.html"))
    expect(refererFor(OTHER)).toBe("")
    vi.unstubAllGlobals()
  })

  it("goes by the picture's policy before the page's, and by the last of the page's", () => {
    // What browsers still read "never" as.
    document.head.innerHTML =
      '<meta name="referrer" content="origin"><meta name="referrer" content="never">'
    const image = document.createElement("img")
    expect(refererFor(OTHER, image)).toBe("")
    image.referrerPolicy = "origin"
    expect(refererFor(OTHER, image)).toBe(`${ORIGIN}/`)
  })
})
