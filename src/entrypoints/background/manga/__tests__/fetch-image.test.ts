import type { Browser } from "#imports"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser, storage } from "#imports"
import { fetchMangaImage, MangaImageFetchError } from "../fetch-image"

const PICTURE = "https://img.manga.example/c1/1.jpg"
const PAGE = "https://manga.example/c1"

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

/** What happened, in order: the header rules set and removed, and the requests made. */
let log: string[] = []

/** The Referer that the rule now set gives a request; null without one. */
let refererSet: string | null = null

interface HeaderRule {
  id: number
  condition: object
  action: { requestHeaders: { value: string }[] }
}

const updateSessionRules = vi.fn<
  (update: { removeRuleIds?: number[]; addRules?: HeaderRule[] }) => Promise<void>
>(async ({ addRules }) => {
  log.push(addRules ? "rule set" : "rule removed")
  refererSet = addRules?.[0]?.action.requestHeaders[0]!.value ?? null
})

/** What the browser gives for a redirect that it was told not to follow. */
const REDIRECT = { type: "opaqueredirect", ok: false, status: 0, url: "" } as Response

function redirectedTo(url: string) {
  return Object.defineProperty(new Response("the picture"), "url", { value: url })
}

const NORMAL_TAB = { incognito: false, cookieStoreId: "firefox-default" }

/** Asks for the picture at `url` as the page at `page` does, with `referrer` as its Referer. */
function fetchFor(
  url: string,
  page: string,
  referrer = page,
  signal?: AbortSignal,
  tab: object = NORMAL_TAB,
) {
  const address = { url, page: new URL(page).origin, referrer }
  return fetchMangaImage(address, tab as Browser.tabs.Tab, signal)
}

/** The background of a Firefox that always browses privately is private too. */
function setBackgroundPrivate(inIncognitoContext: boolean) {
  Object.defineProperty(browser, "extension", {
    configurable: true,
    value: { inIncognitoContext },
  })
}

function credentialsSent() {
  return fetchMock.mock.calls.map(([, init]) => init.credentials)
}

beforeEach(() => {
  log = []
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url) => {
    log.push(`asked for ${url}`)
    return new Response("the picture")
  })
  vi.stubGlobal("fetch", fetchMock)
  updateSessionRules.mockClear()
  Object.defineProperty(browser, "declarativeNetRequest", {
    configurable: true,
    value: { updateSessionRules, getSessionRules: async () => [] },
  })
  setBackgroundPrivate(false)
})

afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(browser, "declarativeNetRequest")
  Reflect.deleteProperty(browser, "extension")
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// The page names the address: a hostile one could name any site the reader is signed in to.
describe("the reader's cookies", () => {
  it.each([
    ["the page's own host", "https://manga.example/1.jpg", PAGE, "include"],
    ["another host of its site", PICTURE, "https://www.manga.example/c1", "include"],
    ["another site", "https://img.pictures.example/1.jpg", PAGE, "omit"],
    ["a site that ends as its own does", "https://notmanga.example/1.jpg", PAGE, "omit"],
    ["its site in Japan", "https://img.manga.co.jp/1.jpg", "https://www.manga.co.jp/c1", "include"],
    ["another site in Japan", "https://bank.co.jp/1.jpg", "https://manga.co.jp/c1", "omit"],
    ["another numbered host", "http://203.0.113.7/1.jpg", "http://198.51.113.7/c1", "omit"],
  ] as const)("for %s", async (_, url, page, credentials) => {
    await fetchFor(url, page)
    expect(credentialsSent()).toEqual([credentials])
  })

  // The background has one set of them, whichever tab asks.
  it.each([
    ["a Chrome tab", { incognito: false }, false, "include"],
    ["a private window", { incognito: true }, false, "omit"],
    ["a Firefox container", { ...NORMAL_TAB, cookieStoreId: "firefox-container-2" }, false, "omit"],
    [
      "a Firefox that always browses privately",
      { incognito: true, cookieStoreId: "firefox-private" },
      true,
      "include",
    ],
  ] as const)("for %s", async (_, tab, backgroundPrivate, credentials) => {
    setBackgroundPrivate(backgroundPrivate)
    await fetchFor("https://manga.example/1.jpg", PAGE, undefined, undefined, tab)
    expect(credentialsSent()).toEqual([credentials])
  })

  it("stay with the address the page named, when that one redirects", async () => {
    fetchMock.mockResolvedValueOnce(REDIRECT)
    fetchMock.mockResolvedValueOnce(redirectedTo("https://cdn.example/1.jpg"))
    expect(new TextDecoder().decode(await fetchFor(PICTURE, PAGE))).toBe("the picture")
    expect(fetchMock.mock.calls.map(([, { credentials, redirect }]) => [credentials, redirect]))
      // The browser follows the second one by itself.
      .toEqual([
        ["include", "manual"],
        ["omit", undefined],
      ])
  })
})

describe("the reader's own files", () => {
  const FILE = "file:///Users/ada/picture.png"

  it("are for a page that is one of them", async () => {
    const address = { url: FILE, page: "file://", referrer: "" }
    const bytes = await fetchMangaImage(address, undefined)
    expect(new TextDecoder().decode(bytes)).toBe("the picture")
    expect(credentialsSent()).toEqual(["omit"])
  })

  it("aren't for a website that names one", async () => {
    await expect(fetchFor(FILE, PAGE)).rejects.toThrow("Not a picture's address")
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("the reader's own network", () => {
  it.each([
    "http://localhost:3000/1.jpg",
    "http://127.0.0.1/1.jpg",
    "http://[::1]/1.jpg",
    "http://[fd12:3456::1]/1.jpg",
    "http://[::ffff:192.168.1.1]/1.jpg",
    "http://192.168.1.1/1.jpg",
    "http://172.20.0.1/1.jpg",
    "http://10.0.0.1/1.jpg",
    // 192.168.1.1, as one number.
    "http://3232235777/1.jpg",
    "http://printer.local/1.jpg",
    "http://nas/1.jpg",
  ])("isn't asked for %s by a page from outside it", async (url) => {
    await expect(fetchFor(url, PAGE)).rejects.toThrow("Not a picture's address")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("is asked by a page that is in it", async () => {
    await fetchFor("http://192.168.1.20:8080/1.jpg", "http://192.168.1.20/c1")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("isn't told of when an address outside it leads there", async () => {
    fetchMock.mockResolvedValueOnce(REDIRECT)
    fetchMock.mockResolvedValueOnce(redirectedTo("http://192.168.1.1/admin.png"))
    await expect(fetchFor(PICTURE, PAGE)).rejects.toMatchObject({ status: null })
  })
})

it.each(["data:image/png;base64,AAAA", "file:///etc/hosts", "chrome-extension://abc/icon.png"])(
  "asks for no %s",
  async (url) => {
    await expect(fetchFor(url, PAGE)).rejects.toThrow("Not a picture's address")
    expect(fetchMock).not.toHaveBeenCalled()
  },
)

describe("the Referer", () => {
  it("is set for the one request, and no longer than that runs", async () => {
    await fetchFor(PICTURE, PAGE)
    await vi.waitFor(() => {
      expect(log).toEqual(["rule set", `asked for ${PICTURE}`, "rule removed"])
    })
    const [[set], [removed]] = updateSessionRules.mock.calls as [
      Parameters<typeof updateSessionRules>,
      Parameters<typeof updateSessionRules>,
    ]
    const rule = set.addRules![0]!
    expect(rule.condition).toEqual({
      urlFilter: `|${PICTURE}|`,
      requestMethods: ["get"],
      resourceTypes: ["xmlhttprequest"],
      // The extension's own requests: from no tab, and asked for by its own origin.
      tabIds: [-1],
      initiatorDomains: [new URL(browser.runtime.getURL("/")).host],
    })
    expect(rule.action).toEqual({
      type: "modifyHeaders",
      requestHeaders: [{ header: "referer", operation: "set", value: PAGE }],
    })
    expect(removed).toEqual({ removeRuleIds: [rule.id] })
  })

  // Sites whose pictures' host refuses every other site's have their pages send none.
  it("is left out of a second request when the picture is refused with it", async () => {
    fetchMock.mockImplementationOnce(async (url) => {
      log.push(`asked for ${url}`)
      return new Response("", { status: 403 })
    })
    expect(new TextDecoder().decode(await fetchFor(PICTURE, PAGE))).toBe("the picture")
    expect(log).toEqual([
      "rule set",
      `asked for ${PICTURE}`,
      "rule removed",
      `asked for ${PICTURE}`,
    ])
  })

  it("isn't what a server in trouble minds: it is asked once", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 503 }))
    await expect(fetchFor(PICTURE, PAGE)).rejects.toMatchObject({ status: 503 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("is not set for a page that sends none, which is asked for once", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 403 }))
    await expect(fetchFor(PICTURE, PAGE, "")).rejects.toMatchObject({ status: 403 })
    expect(updateSessionRules).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  describe("of a server that wants to know which page it is for", () => {
    /** The Referer without which it refuses. */
    const WHOLE = "https://manga.example/c1?page=2"
    const ADDRESS = {
      url: PICTURE,
      page: "https://manga.example",
      referrer: "https://manga.example/",
      wholeReferrer: WHOLE,
    }

    /** The Referer of each request made, null for none. */
    let referers: (string | null)[] = []

    beforeEach(async () => {
      await storage.removeItem("session:mangaWholeReferrerWanted")
      referers = []
      fetchMock.mockImplementation(async () => {
        referers.push(refererSet)
        return new Response("the picture", { status: refererSet === WHOLE ? 200 : 403 })
      })
    })

    it("is the page's whole address last, where the browser tells it that itself", async () => {
      await fetchMangaImage(ADDRESS, undefined)
      expect(referers).toEqual(["https://manga.example/", null, WHOLE])
    })

    it("is that first from then on, also from a background that started anew", async () => {
      await fetchMangaImage(ADDRESS, undefined)
      referers = []
      vi.resetModules()
      const { fetchMangaImage: fetchAnew } = await import("../fetch-image")
      await fetchAnew({ ...ADDRESS, url: "https://img2.manga.example/c1/2.jpg" }, undefined)
      expect(referers).toEqual([WHOLE])
      // Another site's pages may have another policy, and another server.
      referers = []
      const other = {
        ...ADDRESS,
        page: "https://other.example",
        referrer: "https://other.example/",
      }
      await fetchAnew(other, undefined)
      expect(referers).toEqual(["https://other.example/", null, WHOLE])
    })

    it("is never that where the browser tells it less", async () => {
      await fetchMangaImage(ADDRESS, undefined)
      referers = []
      const { wholeReferrer: _, ...address } = ADDRESS
      await expect(fetchMangaImage(address, undefined)).rejects.toMatchObject({ status: 403 })
      expect(referers).toEqual(["https://manga.example/", null])
    })

    it("is all three where none helps, and the whole address isn't kept", async () => {
      fetchMock.mockResolvedValue(new Response("", { status: 404 }))
      await expect(fetchMangaImage(ADDRESS, undefined)).rejects.toMatchObject({ status: 404 })
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(await storage.getItem("session:mangaWholeReferrerWanted")).toBeNull()
    })

    it("is asked with no other once it is in trouble", async () => {
      fetchMock.mockResolvedValue(new Response("", { status: 503 }))
      await expect(fetchMangaImage(ADDRESS, undefined)).rejects.toMatchObject({ status: 503 })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  })

  it("is let go of when the request fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    await expect(fetchFor(PICTURE, PAGE)).rejects.toBeInstanceOf(MangaImageFetchError)
    await vi.waitFor(() => expect(log).toEqual(["rule set", "rule removed"]))
  })

  it("is left out where no rule can be set", async () => {
    updateSessionRules.mockRejectedValueOnce(new Error("No permission"))
    await fetchFor(PICTURE, PAGE)
    expect(log).toEqual([`asked for ${PICTURE}`])
  })
})

describe("a picture that doesn't come", () => {
  it.each([
    [403, true],
    [404, true],
    [429, false],
    [503, false],
  ])("with a %i is one its site keeps from us: %s", async (status, refused) => {
    fetchMock.mockResolvedValue(new Response("", { status }))
    await expect(fetchFor(PICTURE, PAGE)).rejects.toMatchObject({ status, refused })
  })

  /** A server that takes the request and never answers. */
  function neverAnswered() {
    fetchMock.mockImplementation(
      (_, { signal }) =>
        new Promise((_resolve, reject) => {
          signal!.addEventListener("abort", () => reject(signal!.reason as Error))
        }),
    )
  }

  it("is given up after a while, as one that can't be reached", async () => {
    vi.useFakeTimers()
    neverAnswered()
    const picture = fetchFor(PICTURE, PAGE)
    picture.catch(() => {})
    await vi.advanceTimersByTimeAsync(30_000)
    await expect(picture).rejects.toMatchObject({ status: null, refused: false })
  })

  // The reader moved on: nothing failed.
  it("is let go of at once when its page is", async () => {
    neverAnswered()
    const page = new AbortController()
    const picture = fetchFor(PICTURE, PAGE, PAGE, page.signal)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    page.abort()
    await expect(picture).rejects.not.toBeInstanceOf(MangaImageFetchError)
  })
})
