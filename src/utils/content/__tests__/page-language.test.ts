// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CONTENT_WRAPPER_CLASS } from "@/utils/constants/dom-labels"
import { registerTranslationOnlyAnchorState } from "@/utils/host/translate/core/translation-state"
import { getMainLanguages, MAX_CHARACTERS_READ } from "@/utils/text-languages/language-profile"
import {
  detectPageLanguages,
  getPageLanguages,
  readPageLanguages,
  readPageText,
} from "../page-language"

const ENGLISH =
  "Coffee is a beverage brewed from roasted, ground coffee beans. It has a stimulating effect on people, mostly because of the caffeine in it. Once ripe, the berries are picked, processed and dried before they are roasted."
const CHINESE =
  "咖啡是用经过烘焙的咖啡豆制作出来的饮料，是世界上流行范围最为广泛的饮料之一。咖啡树原产于非洲，现在在许多热带国家种植。"

const noPause = async () => {}

async function getPageLanguage() {
  return getMainLanguages(await detectPageLanguages(document, noPause))[0]
}

function setPage(body: string, { lang = "", head = "" } = {}) {
  document.documentElement.lang = lang
  document.head.innerHTML = head
  document.body.innerHTML = body
}

beforeEach(() => setPage(""))

afterEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState({}, "", "/")
})

describe("readPageText", () => {
  it("reads blocks, with inline elements as part of the text around them", () => {
    setPage(
      `<p>One <b>bold</b> word</p><div>before<p>inside</p>after</div>first line<br>second line`,
    )
    expect(readPageText(document)).toEqual([
      "One bold word",
      "before",
      "inside",
      "after",
      "first line",
      "second line",
    ])
  })

  it("leaves out what is not the page's own text", () => {
    setPage(`
      <p>Text</p>
      <script>script</script>
      <style>style</style>
      <textarea>draft</textarea>
      <select><option>Afghanistan</option></select>
      <p>Run <code>npm install</code> first</p>
    `)
    expect(readPageText(document)).toEqual(["Text", "Run first"])
  })

  it("reads headers, menus and code only on a page with next to no other text", () => {
    const outside = `<header>Site name</header><nav>Menu</nav><pre>const code = 1</pre>`
    setPage(`${outside}<main>${ENGLISH}</main>`)
    expect(readPageText(document)).toEqual([ENGLISH])

    setPage(`${outside}<main>Hi</main>`)
    expect(readPageText(document)).toEqual(["Hi", "Site name", "Menu", "const code = 1"])
  })

  it("stops once it has read enough", () => {
    setPage(`<p>${ENGLISH}</p>`.repeat(500))
    const length = readPageText(document).join("").length
    expect(length).toBeGreaterThanOrEqual(MAX_CHARACTERS_READ)
    expect(length).toBeLessThan(MAX_CHARACTERS_READ + ENGLISH.length)
  })

  it("reads a translated page as it was before", () => {
    setPage(`
      <p>Original<span class="${CONTENT_WRAPPER_CLASS}">译文</span></p>
      <p id="swapped">译文</p>
    `)
    const anchor = document.getElementById("swapped")!
    const node = anchor.firstChild as Text
    registerTranslationOnlyAnchorState({
      anchor,
      attributeAdjustments: [],
      swaps: [
        {
          walkId: "walk",
          runNodes: [node],
          expectedRunText: "译文",
          items: [{ node, originalValue: "Replaced original", translatedValue: "译文" }],
          attributeItems: [],
        },
      ],
    })
    expect(readPageText(document)).toEqual(["Original", "Replaced original"])
  })
})

describe("detectPageLanguages", () => {
  it("goes by the text when the page declares another language", async () => {
    setPage(`<p>${CHINESE}</p>`, { lang: "en" })
    expect(await getPageLanguage()).toBe("zh-Hans")

    setPage(`<p>${ENGLISH}</p>`, { lang: "zh-CN" })
    expect(await getPageLanguage()).toBe("en")
  })

  it.each([
    ["its lang attribute", { lang: "ja-JP" }],
    ["a meta tag", { head: `<meta property="og:locale" content="ja_JP">` }],
    [
      "the first label that names a language",
      { lang: "xx", head: `<meta http-equiv="Content-Language" content="ja">` },
    ],
  ])("goes by %s while there is no text to read", async (_, page) => {
    setPage("", page)
    expect(await getPageLanguage()).toBe("ja")
  })

  // On every page load, so it must not make the browser work out styles or layout.
  it("does not clone the document or read computed styles", async () => {
    setPage(`<article><p>${ENGLISH}</p></article>`)
    const cloneNode = vi.spyOn(Node.prototype, "cloneNode")
    const getComputedStyle = vi.spyOn(window, "getComputedStyle")
    await getPageLanguage()
    expect(cloneNode).not.toHaveBeenCalled()
    expect(getComputedStyle).not.toHaveBeenCalled()
  })
})

describe("getPageLanguages", () => {
  const getCurrentLanguage = async () => getMainLanguages(await getPageLanguages())[0]

  it("keeps what it read until the page is another one or is read again", async () => {
    window.history.replaceState({}, "", "/first")
    setPage(`<p>${ENGLISH}</p>`)
    expect(await getCurrentLanguage()).toBe("en")

    setPage(`<p>${CHINESE}</p>`)
    window.history.replaceState({}, "", "/first?tab=2#part")
    expect(await getCurrentLanguage()).toBe("en")
    await readPageLanguages()
    expect(await getCurrentLanguage()).toBe("zh-Hans")

    setPage(`<p>${ENGLISH}</p>`)
    window.history.replaceState({}, "", "/second")
    expect(await getCurrentLanguage()).toBe("en")
  })

  it("goes by the last read while the page is read again", async () => {
    window.history.replaceState({}, "", "/third")
    setPage(`<p>${ENGLISH}</p>`)
    await readPageLanguages()

    setPage(`<p>${CHINESE}</p>`)
    const again = readPageLanguages()
    expect(await getCurrentLanguage()).toBe("en")
    await again
    expect(await getCurrentLanguage()).toBe("zh-Hans")
  })
})
