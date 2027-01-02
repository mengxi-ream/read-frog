// @vitest-environment jsdom

import type { PageLanguages } from "../page-language"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CONTENT_WRAPPER_CLASS } from "@/utils/constants/dom-labels"
import { registerTranslationOnlyAnchorState } from "@/utils/host/translate/core/translation-state"
import { getMainLanguages, MAX_CHARACTERS_READ } from "@/utils/text-languages/language-profile"
import {
  detectPageLanguages,
  getLanguagesAround,
  getPageLanguages,
  readPageAgain,
  readPageLanguages,
  readPageText,
} from "../page-language"

const ENGLISH =
  "Coffee is a beverage brewed from roasted, ground coffee beans. It has a stimulating effect on people, mostly because of the caffeine in it. Once ripe, the berries are picked, processed and dried before they are roasted."
const CHINESE =
  "咖啡是用经过烘焙的咖啡豆制作出来的饮料，是世界上流行范围最为广泛的饮料之一。咖啡树原产于非洲，现在在许多热带国家种植。"

const noPause = async () => {}

async function getPageLanguage() {
  const { profile } = await detectPageLanguages(document, noPause)
  return getMainLanguages(profile)[0]
}

function setPage(body: string, { lang = "", head = "" } = {}) {
  document.documentElement.lang = lang
  document.head.innerHTML = head
  document.body.innerHTML = body
}

beforeEach(() => setPage(""))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState({}, "", "/")
})

function readTexts() {
  const { main, rest } = readPageText(document)
  return { main: main.map(({ text }) => text), rest: rest.map(({ text }) => text) }
}

describe("readPageText", () => {
  it("reads blocks, with inline elements as part of the text around them", () => {
    setPage(
      `<p>One <b>bold</b> word</p><div>before<p>inside</p>after</div>first line<br>second line`,
    )
    expect(readTexts().main).toEqual([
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
    expect(readTexts().main).toEqual(["Text", "Run first"])
  })

  it("keeps headers and menus apart, unless there is next to no other text", () => {
    const around = `<header>Site name</header><nav>Menu</nav><pre>const code = 1</pre>`
    setPage(`${around}<main>${ENGLISH}</main>`)
    expect(readTexts()).toEqual({ main: [ENGLISH], rest: ["Site name", "Menu"] })

    setPage(`${around}<main>Hi</main>`)
    expect(readTexts()).toEqual({ main: ["Hi", "Site name", "Menu", "const code = 1"], rest: [] })
  })

  it("tells a long page by its start, and reads on", () => {
    setPage(`<p>${ENGLISH}</p>`.repeat(500))
    const { main, rest } = readTexts()
    expect(main.length).toBe(Math.floor(MAX_CHARACTERS_READ / ENGLISH.length))
    expect(main.length + rest.length).toBe(500)
  })

  it("stops somewhere on a page without end", () => {
    setPage(`<p>${ENGLISH}</p>`.repeat(2_000))
    const { main, rest } = readTexts()
    expect(main.length + rest.length).toBeLessThan(1_000)
  })

  it("reads shadow roots, without cutting the text their elements stand in", () => {
    setPage(`<p>Hover <x-tip>here</x-tip> first</p><p>Then click</p>`)
    const attach = (host: Element, html: string) => {
      const root = host.attachShadow({ mode: "open" })
      root.innerHTML = html
      return root
    }
    const outer = attach(
      document.querySelector("x-tip")!,
      `<div>A tip <slot></slot></div><x-in></x-in>`,
    )
    attach(outer.querySelector("x-in")!, `<p>and more</p>`)
    expect(readTexts().main).toEqual(["Hover", "here", "first", "Then click", "A tip", "and more"])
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
    expect(readTexts().main).toEqual(["Original", "Replaced original"])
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

  it("tells the languages of a part again only when its text or the label is another", async () => {
    const menu = `<nav><p>${CHINESE}</p></nav>`
    const read = async (body: string, lang = "en", last?: PageLanguages) => {
      setPage(body, { lang })
      const page = await detectPageLanguages(document, noPause, last)
      return { page, profile: page.profile, rest: await page.rest.getLanguages(noPause) }
    }
    const first = await read(`${menu}<p>${ENGLISH}</p>`)

    const withOneMoreWord = await read(`${menu}<p>${ENGLISH}</p><p>More</p>`, "en", first.page)
    expect(withOneMoreWord.profile).toBe(first.profile)
    expect(withOneMoreWord.rest).toBe(first.rest)
    expect(await getLanguagesAround(withOneMoreWord.page, "More")).toBe(first.profile)

    const withMoreText = await read(`${menu}<p>${ENGLISH}</p><p>${CHINESE}</p>`, "en", first.page)
    expect([...withMoreText.profile.shares.keys()]).toEqual(["en", "zh-Hans"])
    expect(withMoreText.rest).toBe(first.rest)

    const withOtherMenu = await read(`<nav>Menu</nav><p>${ENGLISH}</p>`, "en", first.page)
    expect(withOtherMenu.profile).toBe(first.profile)
    expect(withOtherMenu.rest).not.toBe(first.rest)

    const withOtherLabel = await read(`${menu}<p>${ENGLISH}</p>`, "fr", first.page)
    expect(withOtherLabel.profile).not.toBe(first.profile)
  })

  it("does not lose sight of a page that grows a little at every read", async () => {
    let body = `<p>${ENGLISH}</p>`.repeat(10)
    setPage(body)
    let page = await detectPageLanguages(document, noPause)
    for (let count = 0; count < 20; count += 1) {
      body += `<p>${CHINESE}</p>`
      setPage(body)
      page = await detectPageLanguages(document, noPause, page)
    }
    expect(getMainLanguages(page.profile)).toEqual(["zh-Hans"])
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

describe("getLanguagesAround", () => {
  const getShares = async (text: string) => {
    const page = await detectPageLanguages(document, noPause)
    const around = await getLanguagesAround(page, text)
    return around && [...around.shares.keys()]
  }

  it("goes by the part of the page that the text stands in", async () => {
    setPage(`<nav><p>关于我们的咖啡</p><p>${CHINESE}</p></nav><p>Coffee</p><p>${ENGLISH}</p>`)
    expect(await getShares("Coffee")).toEqual(["en"])
    expect(await getShares("关于我们的咖啡")).toEqual(["zh-Hans"])
    expect(await getShares("Tea")).toBeNull()
  })

  it("finds a text whatever its spaces are, and with its code", async () => {
    setPage(`<p>${ENGLISH}</p><p>Run <code>npm  install</code><br>to <b>get</b> it</p>`)
    expect(await getShares("Run npm install\n  to get it")).toEqual(["en"])
  })
})

describe("getPageLanguages", () => {
  const getCurrentLanguage = async () => getMainLanguages((await getPageLanguages()).profile)[0]

  it("keeps what it read until the page is another one or is read again", async () => {
    window.history.replaceState({}, "", "/first")
    setPage(`<p>${ENGLISH}</p>`)
    expect(await getCurrentLanguage()).toBe("en")

    setPage(`<p>${CHINESE}</p>`)
    window.history.replaceState({}, "", "/first?tab=2#part")
    expect(await getCurrentLanguage()).toBe("en")
    await readPageLanguages({ isAwaited: false })
    expect(await getCurrentLanguage()).toBe("zh-Hans")

    setPage(`<p>${ENGLISH}</p>`)
    window.history.replaceState({}, "", "/second")
    expect(await getCurrentLanguage()).toBe("en")
  })

  it("goes by the last read while the page is read again", async () => {
    window.history.replaceState({}, "", "/third")
    setPage(`<p>${ENGLISH}</p>`)
    await readPageLanguages({ isAwaited: false })

    setPage(`<p>${CHINESE}</p>`)
    const again = readPageLanguages({ isAwaited: false })
    expect(await getCurrentLanguage()).toBe("en")
    await again
    expect(await getCurrentLanguage()).toBe("zh-Hans")
  })

  it("stops waiting for the page to be idle once a paragraph waits", async () => {
    window.history.replaceState({}, "", "/never-idle")
    vi.spyOn(document, "hidden", "get").mockReturnValue(false)
    vi.stubGlobal("requestIdleCallback", () => 0)
    setPage(`<p>${ENGLISH}</p>`)
    void readPageLanguages({ isAwaited: false })
    expect(await getCurrentLanguage()).toBe("en")
  })
})

describe("readPageAgain", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("is one read for all who ask, and comes half a second after the last one", async () => {
    window.history.replaceState({}, "", "/growing")
    setPage(`<p>${ENGLISH}</p>`)
    await readPageLanguages({ isAwaited: true })
    setPage(`<p>${CHINESE}</p>`)

    const onRead = vi.fn<() => void>()
    const again = readPageAgain()
    void again.then(onRead)
    expect(readPageAgain()).toBe(again)
    await vi.advanceTimersByTimeAsync(400)
    expect(onRead).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(100)
    expect(getMainLanguages((await again).profile)).toEqual(["zh-Hans"])
    expect(readPageAgain()).not.toBe(again)
  })
})
