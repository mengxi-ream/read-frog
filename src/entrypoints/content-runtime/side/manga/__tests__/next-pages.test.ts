// @vitest-environment jsdom
import type { MangaSite } from "@/utils/manga/site"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextPages } from "../next-pages"
import { UNRULED_SITE } from "../pick-pages"

const SITE: MangaSite = { ...UNRULED_SITE, imageSelector: "#img, .pages", nextPage: "#next" }
const PAGE = { width: 1280, height: 1800 }
/** As wide as a page, and counted as four. */
const STRIP = { width: 1280, height: 15_000 }
const LAST = 9

/** The address of page `number`, as the site's links have it. */
const at = (number: number) => `${window.location.origin}/s/key${number}/77-${number}`

/** What the site's page `number` is like. Its picture may have another `stamp` each time. */
let markup: (number: number, stamp?: string) => string
let asked: { number: number; at: number }[]
/** How the site answers for a page: with its document, unless told otherwise. */
let answerFor: (number: number) => Promise<Response> | Response
/** How large the pictures are, by their file's name; without a size they are still on their way. */
let sizes: Record<string, { width: number; height: number } | null>
let onCome: ReturnType<typeof vi.fn<() => void>>
let next: NextPages

/** The last page links to itself. */
function documentOf(number: number, stamp = "found") {
  const link = at(Math.min(number + 1, LAST))
  return `<a id="next" href="${link}"><img src="/arrow.png"></a>
    <a href="${link}"><img id="img" src="https://n${number}.files.example/${stamp}/${number}.webp"></a>`
}

/** The reader is on page `number`, whose picture came by the address with `stamp` in it. */
function show(number: number, stamp?: string): HTMLImageElement {
  document.body.innerHTML = markup(number, stamp)
  return document.querySelector<HTMLImageElement>("#img")!
}

const names = (images: HTMLImageElement[]) => images.map(({ src }) => src.split("/").at(-1))

/** Looks for the pages after `shown` as the controller does: again whenever something came. */
async function follow(shown: HTMLImageElement, ms: number, site = SITE, pages = 4) {
  onCome.mockImplementation(() => void next.after(shown, site, pages))
  next.after(shown, site, pages)
  await vi.advanceTimersByTimeAsync(ms)
  return names(next.after(shown, site, pages))
}

/** Page 2 is shown, and was found ahead of the reader. */
async function turnToTwo() {
  await follow(show(1), 1000)
  const shown = show(2)
  asked = []
  return shown
}

beforeEach(() => {
  vi.useFakeTimers()
  // The browser's own isn't among the timers that are faked.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), ms)
    return controller.signal
  })
  asked = []
  sizes = {}
  markup = documentOf
  answerFor = (number) => new Response(markup(number))
  vi.stubGlobal(
    "fetch",
    vi.fn(async (address: string, { signal }: RequestInit) => {
      const number = Number(address.split("-").at(-1))
      asked.push({ number, at: Date.now() })
      return await new Promise<Response>((resolve, reject) => {
        signal!.addEventListener("abort", () => reject(signal!.reason as Error))
        void Promise.resolve(answerFor(number)).then(resolve, reject)
      })
    }),
  )
  const picture = HTMLImageElement.prototype
  const sizeOf = ({ src }: HTMLImageElement) => {
    const size = sizes[src.split("/").at(-1)!]
    return size === undefined ? PAGE : size
  }
  vi.spyOn(picture, "naturalWidth", "get").mockImplementation(function (this: HTMLImageElement) {
    return sizeOf(this)?.width ?? 0
  })
  vi.spyOn(picture, "naturalHeight", "get").mockImplementation(function (this: HTMLImageElement) {
    return sizeOf(this)?.height ?? 0
  })
  vi.spyOn(picture, "complete", "get").mockImplementation(function (this: HTMLImageElement) {
    return sizeOf(this) !== null
  })
  onCome = vi.fn<() => void>()
  next = new NextPages(onCome)
})

afterEach(() => {
  next.stop()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("the pages after the one on screen", () => {
  it("have their pictures asked for by the policy written there, be it an old name for one", async () => {
    markup = (number) => documentOf(number).replace('id="img"', 'id="img" referrerpolicy="always"')
    const shown = show(1)
    await follow(shown, 1_000)
    expect(next.after(shown, SITE, 4).map((image) => image.referrerPolicy)).toEqual(["always"])
  })

  it("are the next one only in a document that the reader hasn't turned in", async () => {
    expect(await follow(show(1), 10_000)).toEqual(["2.webp"])
    expect(asked.map(({ number }) => number)).toEqual([2])
  })

  it("are the next four once they have, asked for one at a time, a second apart", async () => {
    const shown = await turnToTwo()
    expect(await follow(shown, 10_000)).toEqual(["3.webp", "4.webp", "5.webp", "6.webp"])
    expect(asked.map(({ number }) => number)).toEqual([3, 4, 5, 6])
    const gaps = asked.slice(1).map((page, index) => page.at - asked[index]!.at)
    expect(gaps).toEqual([1000, 1000, 1000])
  })

  it("are only asked for where they aren't known yet", async () => {
    await follow(await turnToTwo(), 10_000)
    asked = []
    expect(await follow(show(3), 10_000)).toEqual(["4.webp", "5.webp", "6.webp", "7.webp"])
    expect(await follow(show(2), 10_000)).toEqual(["3.webp", "4.webp", "5.webp", "6.webp"])
    expect(asked.map(({ number }) => number)).toEqual([7])
  })

  it("wait for a page that takes its time, and for nothing else meanwhile", async () => {
    const shown = await turnToTwo()
    let answer: (response: Response) => void = () => {}
    answerFor = () => new Promise((resolve) => (answer = resolve))
    expect(await follow(shown, 5000)).toEqual([])
    expect(asked).toHaveLength(1)
    answerFor = (number) => new Response(markup(number))
    answer(new Response(markup(3)))
    expect(await follow(shown, 5000)).toEqual(["3.webp", "4.webp", "5.webp", "6.webp"])
  })

  it("end with the last one, which links to itself", async () => {
    await follow(await turnToTwo(), 0)
    await vi.advanceTimersByTimeAsync(1000)
    asked = []
    expect(await follow(show(LAST - 1), 10_000)).toEqual([`${LAST}.webp`])
    expect(await follow(show(LAST), 10_000)).toEqual([])
    expect(asked.map(({ number }) => number)).toEqual([LAST])
  })

  it("are none on the last one, also where the reader opened that first", async () => {
    expect(await follow(show(LAST), 10_000)).toEqual([])
    expect(asked).toHaveLength(1)
  })

  it("are fewer where long strips make up the allowance", async () => {
    const shown = await turnToTwo()
    sizes = { "4.webp": STRIP }
    expect(await follow(shown, 10_000)).toEqual(["3.webp", "4.webp"])
    expect(asked.map(({ number }) => number)).toEqual([3, 4])
  })

  it.each([
    ["the site refuses", () => new Response("Too fast", { status: 403 })],
    ["has nothing of a reader's", () => new Response("<p>Too fast</p>")],
    ["the network fails", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["never comes", () => new Promise<Response>(() => {})],
  ])("end before one that %s, which isn't asked for again", async (_, answer) => {
    const shown = await turnToTwo()
    answerFor = (number) => (number === 4 ? answer() : new Response(markup(number)))
    expect(await follow(shown, 60_000)).toEqual(["3.webp"])
    expect(asked.map(({ number }) => number)).toEqual([3, 4])
    // The reader gets there all the same, and its link leads on.
    expect(await follow(show(4), 60_000)).toEqual(["5.webp", "6.webp", "7.webp", "8.webp"])
    expect(asked.map(({ number }) => number)).toEqual([3, 4, 5, 6, 7, 8])
  })

  it.each([
    ["leads to another site", `<a id="next" href="https://elsewhere.example/s/3">`],
    ["is no address", `<a id="next" href="javascript:void(0)">`],
    ["is broken", `<a id="next" href="https://">`],
    ["isn't there", ""],
  ])("are none where the link %s", async (_, link) => {
    const shown = show(1)
    document.querySelector("#next")!.outerHTML = link
    expect(await follow(shown, 5000)).toEqual([])
    expect(asked).toEqual([])
  })

  it("have their pictures where their own address puts them", async () => {
    const shown = show(1)
    markup = () =>
      `<a id="next" href="77-3"></a><div class="pages"><img src="a.webp"><img src="../b.webp"></div><img src="/logo.png">`
    onCome.mockImplementation(() => void next.after(shown, SITE, 4))
    next.after(shown, SITE, 4)
    await vi.advanceTimersByTimeAsync(1000)
    expect(next.after(shown, SITE, 4).map(({ src }) => src)).toEqual([
      `${window.location.origin}/s/key2/a.webp`,
      `${window.location.origin}/s/b.webp`,
    ])
  })

  it("are forgotten as the reader leaves the site, with what is still on its way", async () => {
    const shown = await turnToTwo()
    answerFor = () => new Promise(() => {})
    next.after(shown, SITE, 4)
    next.stop()
    onCome.mockClear()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(onCome).not.toHaveBeenCalled()

    answerFor = (number) => new Response(markup(number))
    asked = []
    expect(await follow(show(2), 10_000)).toEqual(["3.webp"])
    expect(asked.map(({ number }) => number)).toEqual([3])
  })
})

describe("a page the reader turned to", () => {
  const find = (shown: HTMLImageElement) => next.find(shown, SITE)?.src ?? null

  it("is known by the address it was found by", async () => {
    await turnToTwo()
    expect(find(show(2, "given-again"))).toBe("https://n2.files.example/found/2.webp")
  })

  it("isn't taken for another one", async () => {
    await follow(await turnToTwo(), 10_000)
    expect(find(show(1))).toBeNull()
    // The bar has the next page's address before its picture comes: the link tells.
    const shown = show(3, "given-again")
    window.history.replaceState(null, "", new URL(at(4)).pathname)
    expect(find(shown)).toBe("https://n3.files.example/found/3.webp")
  })

  it("isn't told by its place alone: the file must be the same", async () => {
    await turnToTwo()
    const shown = show(2, "given-again")
    shown.src = "https://n2.files.example/given-again/2-large.webp"
    expect(find(shown)).toBeNull()
    sizes = { "2.webp": STRIP }
    const resized = show(2)
    Object.defineProperty(resized, "naturalHeight", { value: 1700 })
    expect(find(resized)).toBeNull()
  })

  it("is told by its link where every page's file has the same name", async () => {
    markup = (number, stamp) =>
      documentOf(number, stamp).replaceAll(`/${number}.webp`, "/page.webp")
    await follow(await turnToTwo(), 10_000)
    expect(find(show(4, "given-again"))).toBe("https://n4.files.example/found/page.webp")
  })

  it("is left unknown where two pages with the same file link to the same place", async () => {
    markup = (number) => documentOf(number).replaceAll(`/${number}.webp`, "/page.webp")
    await follow(await turnToTwo(), 10_000)
    await follow(show(LAST - 2), 10_000)
    expect(find(show(LAST))).toBeNull()
  })
})
