// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { refererFor, wholeReferrerFor } from "../referrer"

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
      '<meta name="referrer" content="origin"><meta name="referrer" content="Never">'
    const image = document.createElement("img")
    expect(refererFor(OTHER, image)).toBe("")
    image.referrerPolicy = "origin"
    expect(refererFor(OTHER, image)).toBe(`${ORIGIN}/`)
  })
})

// What a server that refuses the picture otherwise may be told.
describe("the page's whole address", () => {
  const SECURE = new URL("https://manga.example/c/21?book=7#page=4")
  const WHOLE = "https://manga.example/c/21?book=7"

  function from(page: URL, url: string, policy: string) {
    vi.stubGlobal("location", page)
    const image = document.createElement("img")
    // jsdom doesn't make this of `referrerPolicy`.
    image.setAttribute("referrerpolicy", policy)
    const byPicture = wholeReferrerFor(url, image)
    document.head.innerHTML = `<meta name="referrer" content="${policy}">`
    expect(wholeReferrerFor(url)).toBe(byPicture)
    return byPicture
  }

  afterEach(() => {
    document.head.replaceChildren()
    vi.unstubAllGlobals()
  })

  it.each([
    ["no-referrer-when-downgrade", WHOLE],
    ["unsafe-url", WHOLE],
    ["", undefined],
    ["no-referrer", undefined],
    ["same-origin", undefined],
    ["origin", undefined],
    ["strict-origin", undefined],
    ["origin-when-cross-origin", undefined],
    ["strict-origin-when-cross-origin", undefined],
  ])("is for a page whose policy has the browser tell it: %s", (policy, whole) => {
    expect(from(SECURE, OTHER, policy)).toBe(whole)
  })

  // As Chrome, Edge and Brave do with each.
  it.each([
    ["Always", WHOLE],
    ["Unsafe-URL", WHOLE],
    ["default", undefined],
    ["never", undefined],
    ["origin-when-crossorigin", undefined],
    [" unsafe-url", undefined],
    ["unsafe-url\n", undefined],
  ])("is for what browsers read as such a policy: %j", (policy, whole) => {
    expect(from(SECURE, OTHER, policy)).toBe(whole)
  })

  it("isn't told where the picture has a policy of its own, be it by an old name", () => {
    vi.stubGlobal("location", SECURE)
    document.head.innerHTML = '<meta name="referrer" content="unsafe-url">'
    const image = document.createElement("img")
    expect(wholeReferrerFor(OTHER, image)).toBe(WHOLE)
    for (const policy of ["origin", "never", "default", "origin-when-crossorigin"]) {
      image.setAttribute("referrerpolicy", policy)
      expect(wholeReferrerFor(OTHER, image)).toBeUndefined()
    }
  })

  it("has nothing in it that a browser leaves out", () => {
    const page = new URL("https://ada:secret@manga.example/c/21?book=7#page=4")
    expect(from(page, OTHER, "unsafe-url")).toBe(WHOLE)
  })

  it.each([
    ["in the open, for a picture that isn't asked for over https", SECURE, OTHER.replace("s", "")],
    ["where it is longer than a browser sends", new URL(`${WHOLE}&t=${"a".repeat(4096)}`), OTHER],
    ["where its own server gives the picture", SECURE, "https://manga.example/img/1.jpg"],
    ["of a local page", new URL("file:///Users/ada/page.html"), OTHER],
  ])("isn't told %s", (_, page, url) => {
    expect(from(page, url, "unsafe-url")).toBeUndefined()
  })

  it.each(["firefox", "safari"])("isn't told in %s, which tells no more than the site", (name) => {
    vi.stubEnv("BROWSER", name)
    expect(from(SECURE, OTHER, "unsafe-url")).toBeUndefined()
    vi.unstubAllEnvs()
  })

  it("isn't told in Brave either, which has Chrome's build", () => {
    vi.stubGlobal("navigator", { brave: {} })
    expect(from(SECURE, OTHER, "unsafe-url")).toBeUndefined()
  })

  it("goes over http from a page that came so", () => {
    const page = new URL("http://manga.example/c/21")
    const picture = "http://img.pictures.example/1.jpg"
    expect(from(page, picture, "no-referrer-when-downgrade")).toBe(page.href)
  })
})
