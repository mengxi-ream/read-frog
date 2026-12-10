// @vitest-environment jsdom
import { PDF_READER_TITLE_ATTRIBUTE } from "@read-frog/definitions"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearAppliedDocumentTitleTranslation,
  setAppliedDocumentTitleTranslation,
} from "@/utils/content/document-title"
import {
  getEbookNoteOrigin,
  getEbookReaderNoteOrigin,
  getPageNoteOrigin,
  getVideoNoteOrigin,
} from "../note-origin"

const mockOfficialOrigins = vi.hoisted(() => ({ value: [] as string[] }))

vi.mock("@/env", () => ({
  env: {
    get WXT_OFFICIAL_SITE_ORIGINS() {
      return mockOfficialOrigins.value
    },
  },
}))

const EBOOK_ID = "33333333-3333-4333-8333-333333333333"

describe("getPageNoteOrigin", () => {
  it("records an http(s) page with its trimmed title", () => {
    expect(
      getPageNoteOrigin({ href: "https://example.com/a?b=1#c", title: "  An article \n" }),
    ).toEqual({ kind: "webpage", url: "https://example.com/a?b=1#c", title: "An article" })
  })

  it("leaves out an empty title", () => {
    expect(getPageNoteOrigin({ href: "https://example.com/", title: "   " })).toEqual({
      kind: "webpage",
      url: "https://example.com/",
    })
  })

  it("records readfrog.app pages such as the guide like any other page", () => {
    expect(
      getPageNoteOrigin({ href: "https://readfrog.app/guide/step-1", title: "Guide" }),
    ).toEqual({ kind: "webpage", url: "https://readfrog.app/guide/step-1", title: "Guide" })
  })

  it("strips credential query parameters", () => {
    const origin = getPageNoteOrigin({
      href: "https://example.com/doc?token=secret&page=2",
      title: "Doc",
    })
    expect(origin?.kind).toBe("webpage")
    expect(origin && "url" in origin ? origin.url : "").not.toContain("secret")
  })

  it.each([
    "chrome-extension://abcdefghijklmnop/translation-hub.html",
    "moz-extension://1234/options.html",
    "file:///Users/reader/book.html",
    "about:blank",
    "",
  ])("gives no origin for %s", (href) => {
    expect(getPageNoteOrigin({ href, title: "Page" })).toBeNull()
  })
})

describe("getEbookNoteOrigin", () => {
  it("records the book and the selection's CFI from the reader", () => {
    expect(getEbookNoteOrigin({ ebookId: EBOOK_ID, cfi: "epubcfi(/6/4!/4/2/1:0)" })).toEqual({
      kind: "ebook",
      ebookId: EBOOK_ID,
      cfi: "epubcfi(/6/4!/4/2/1:0)",
    })
  })

  it("records the book without a CFI when the reader sends none", () => {
    expect(getEbookNoteOrigin({ ebookId: EBOOK_ID })).toEqual({ kind: "ebook", ebookId: EBOOK_ID })
  })

  it("gives no origin when an older reader does not say which book", () => {
    expect(getEbookNoteOrigin({ cfi: "epubcfi(/6/4)" })).toBeNull()
  })

  it("gives no origin for a book id that is not one", () => {
    expect(getEbookNoteOrigin({ ebookId: "book-1" })).toBeNull()
  })
})

describe("getVideoNoteOrigin", () => {
  const page = { href: "https://www.youtube.com/watch?v=abc", title: "A talk - YouTube" }

  it("records the video page", () => {
    expect(getVideoNoteOrigin({}, page)).toEqual({
      kind: "video",
      url: "https://www.youtube.com/watch?v=abc",
      title: "A talk - YouTube",
    })
  })

  it("records the playing time when known", () => {
    expect(getVideoNoteOrigin({ seconds: 83.5 }, page)).toMatchObject({
      kind: "video",
      seconds: 83.5,
    })
  })

  it.each([Number.NaN, -1, Number.POSITIVE_INFINITY])("leaves out a time of %s", (seconds) => {
    expect(getVideoNoteOrigin({ seconds }, page)).not.toHaveProperty("seconds")
  })

  it("links to the platform's video, without the page's title, when the page URL does not name it", () => {
    expect(
      getVideoNoteOrigin(
        { seconds: 7, videoPageUrl: "https://x.com/i/status/1234567890" },
        { href: "https://x.com/home", title: "Home / X" },
      ),
    ).toEqual({ kind: "video", url: "https://x.com/i/status/1234567890", seconds: 7 })
  })

  it("falls back to the page when the platform has no link for the video", () => {
    expect(getVideoNoteOrigin({ videoPageUrl: null }, page)).toMatchObject({
      url: "https://www.youtube.com/watch?v=abc",
    })
  })

  it("gives no origin off http(s)", () => {
    expect(getVideoNoteOrigin({ seconds: 1 }, { href: "file:///movie.html", title: "" })).toBeNull()
  })
})

describe("in a Firefox content script", () => {
  // Content scripts see the page's `URL` objects through Xray wrappers, where
  // the iterators `searchParams.keys()`, `values()` and `entries()` return have
  // `next()` but no `Symbol.iterator`, so spreading one throws (#2470).
  beforeEach(() => {
    const searchParamsPrototype = Object.getPrototypeOf(
      new URL("https://example.com/").searchParams,
    )
    for (const method of ["keys", "values", "entries"] as const) {
      vi.spyOn(searchParamsPrototype, method).mockImplementation(() => ({
        next: () => ({ done: true, value: undefined }),
      }))
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("records the page, without its credential query parameters", () => {
    expect(
      getPageNoteOrigin({ href: "https://example.com/a?token=secret&page=2", title: "A" }),
    ).toEqual({ kind: "webpage", url: "https://example.com/a?page=2", title: "A" })
  })

  it("records the video page", () => {
    expect(
      getVideoNoteOrigin(
        { seconds: 3 },
        { href: "https://www.youtube.com/watch?v=abc", title: "" },
      ),
    ).toEqual({ kind: "video", url: "https://www.youtube.com/watch?v=abc", seconds: 3 })
  })
})

describe("the current page's title", () => {
  afterEach(() => {
    clearAppliedDocumentTitleTranslation()
    document.title = ""
  })

  it("is the page's own title, not the one page translation wrote over it", () => {
    document.title = "青蛙的生活"
    setAppliedDocumentTitleTranslation("The life of frogs", "青蛙的生活")

    expect(getPageNoteOrigin()).toMatchObject({ title: "The life of frogs" })
    expect(getVideoNoteOrigin()).toMatchObject({ title: "The life of frogs" })
  })

  it("is the title the page set itself after a translation", () => {
    setAppliedDocumentTitleTranslation("The life of frogs", "青蛙的生活")
    document.title = "A newer title"

    expect(getPageNoteOrigin()).toMatchObject({ title: "A newer title" })
  })
})

describe("in Read Frog's PDF reader", () => {
  const PDF_NAME = "Attention Is All You Need.pdf"
  let reader: HTMLElement

  beforeEach(() => {
    // jsdom's page stands in for the website's reader page.
    mockOfficialOrigins.value = [window.location.origin]
    document.title = "PDF Reader - Read Frog"
    reader = document.createElement("div")
    document.body.append(reader)
  })

  afterEach(() => {
    reader.remove()
    document.title = ""
    mockOfficialOrigins.value = []
  })

  it("records the open PDF by its trimmed file name", () => {
    reader.setAttribute(PDF_READER_TITLE_ATTRIBUTE, `  ${PDF_NAME} \n`)

    expect(getPageNoteOrigin()).toEqual({ kind: "pdf", title: PDF_NAME })
  })

  it("records a PDF without a title when its name is blank", () => {
    reader.setAttribute(PDF_READER_TITLE_ATTRIBUTE, "   ")

    expect(getPageNoteOrigin()).toEqual({ kind: "pdf" })
  })

  it("records the page itself while no PDF is open", () => {
    expect(getPageNoteOrigin()).toEqual({
      kind: "webpage",
      url: window.location.href,
      title: "PDF Reader - Read Frog",
    })
  })

  it("ignores the attribute on a site that is not Read Frog's", () => {
    mockOfficialOrigins.value = ["https://www.readfrog.app"]
    reader.setAttribute(PDF_READER_TITLE_ATTRIBUTE, PDF_NAME)

    expect(getPageNoteOrigin()).toEqual({
      kind: "webpage",
      url: window.location.href,
      title: "PDF Reader - Read Frog",
    })
  })

  it("leaves book and video origins as they were", () => {
    reader.setAttribute(PDF_READER_TITLE_ATTRIBUTE, PDF_NAME)

    expect(getEbookNoteOrigin({ ebookId: EBOOK_ID })).toEqual({ kind: "ebook", ebookId: EBOOK_ID })
    expect(getVideoNoteOrigin({ seconds: 4 })).toEqual({
      kind: "video",
      url: window.location.href,
      title: "PDF Reader - Read Frog",
      seconds: 4,
    })
  })
})

describe("getEbookReaderNoteOrigin", () => {
  afterEach(() => {
    mockOfficialOrigins.value = []
  })

  it("is the book open in the website's reader, with or without a locale before it", () => {
    mockOfficialOrigins.value = ["https://readfrog.app"]
    const at = (pathname: string, origin = "https://readfrog.app") =>
      getEbookReaderNoteOrigin({ origin, pathname })

    expect(at(`/zh/ebooks/${EBOOK_ID}`)).toEqual({ kind: "ebook", ebookId: EBOOK_ID })
    expect(at(`/ebooks/${EBOOK_ID}/`)).toEqual({ kind: "ebook", ebookId: EBOOK_ID })
    // Another page of the website, or the same path on any other site.
    expect(at("/ebooks/free")).toBeNull()
    expect(at(`/zh/ebooks/${EBOOK_ID}/notes`)).toBeNull()
    expect(at(`/zh/ebooks/${EBOOK_ID}`, "https://example.com")).toBeNull()
  })
})
