// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest"

const { mockCreateMarkdownContent, mockDefuddleConstructor, mockParse } = vi.hoisted(() => ({
  mockCreateMarkdownContent: vi.fn<(...args: any[]) => any>(),
  mockDefuddleConstructor: vi.fn<(...args: any[]) => any>(),
  mockParse: vi.fn<(...args: any[]) => any>(),
}))

async function loadModule() {
  vi.resetModules()
  vi.doMock("defuddle/full", () => ({
    __esModule: true,
    createMarkdownContent: mockCreateMarkdownContent,
    default: class MockDefuddle {
      constructor(...args: unknown[]) {
        mockDefuddleConstructor(...args)
      }

      parse() {
        return mockParse()
      }
    },
  }))
  return await import("../webpage-context")
}

describe("getOrCreateWebPageContext", () => {
  beforeEach(() => {
    mockDefuddleConstructor.mockReset()
    mockCreateMarkdownContent.mockReset()
    mockParse.mockReset()

    mockParse.mockReturnValue({ content: "<h1>Readable page body</h1>" })
    mockCreateMarkdownContent.mockReturnValue("# Readable page body")

    document.head.innerHTML = ""
    document.title = "Original Title"
    document.body.innerHTML = "<main>Page body</main>"
    window.history.replaceState({}, "", "/article")
    delete window.__READ_FROG_TRANSLATED_DOCUMENT_TITLE__
  })

  it("keeps the original title stable on the same URL", async () => {
    const { getOrCreateWebPageContext } = await loadModule()

    const first = await getOrCreateWebPageContext()

    document.title = "Translated Browser Title"
    const second = await getOrCreateWebPageContext()

    expect(first?.webTitle).toBe("Original Title")
    expect(first?.webContent).toBe("# Readable page body")
    expect(second).toEqual({
      url: first?.url,
      webTitle: "Original Title",
      webDescription: "",
      webContent: first?.webContent,
    })
    expect(mockDefuddleConstructor).toHaveBeenCalledTimes(1)
  })

  it("builds the context once for callers that arrive while it is being built", async () => {
    const { getOrCreateWebPageContext } = await loadModule()

    // The first screen of a page starts all of its paragraphs at once.
    const results = await Promise.all(Array.from({ length: 5 }, () => getOrCreateWebPageContext()))

    expect(mockDefuddleConstructor).toHaveBeenCalledTimes(1)
    for (const result of results) {
      expect(result).toBe(results[0])
    }

    await getOrCreateWebPageContext()
    expect(mockDefuddleConstructor).toHaveBeenCalledTimes(1)
  })

  it("does not hand a build for the previous URL to a caller on the new one", async () => {
    const { getOrCreateWebPageContext } = await loadModule()

    const first = getOrCreateWebPageContext()
    document.title = "Next Article Title"
    window.history.replaceState({}, "", "/article-2")
    const second = getOrCreateWebPageContext()

    expect((await first)?.webTitle).toBe("Original Title")
    expect((await second)?.webTitle).toBe("Next Article Title")
    expect((await second)?.url).toBe(window.location.href)
    expect(mockDefuddleConstructor).toHaveBeenCalledTimes(2)

    // The newer build is the one kept.
    expect(await getOrCreateWebPageContext()).toBe(await second)
    expect(mockDefuddleConstructor).toHaveBeenCalledTimes(2)
  })

  it("extracts webpage content with Defuddle and converts it to markdown", async () => {
    const { getOrCreateWebPageContext } = await loadModule()

    const result = await getOrCreateWebPageContext()

    expect(result?.webContent).toBe("# Readable page body")
    expect(mockDefuddleConstructor).toHaveBeenCalledWith(document, {
      url: window.location.href,
      useAsync: false,
    })
    expect(mockCreateMarkdownContent).toHaveBeenCalledWith(
      "<h1>Readable page body</h1>",
      window.location.href,
    )
  })

  it("converts only the leading content that fits the context limit", async () => {
    const leading = `<p>${"a".repeat(1500)}</p><p>${"b".repeat(1500)}</p>`
    const cladogram =
      '<table class="clade"><tr><td>'.repeat(20) + "Anura" + "</td></tr></table>".repeat(20)
    mockParse.mockReturnValueOnce({
      content: `<article>${leading}<h2>Phylogeny</h2>${cladogram}</article>`,
    })
    const { getOrCreateWebPageContext } = await loadModule()

    await getOrCreateWebPageContext()

    expect(mockCreateMarkdownContent).toHaveBeenCalledWith(
      `<article>${leading}</article>`,
      window.location.href,
    )
  })

  it("flattens tables nested inside other tables before converting to markdown", async () => {
    const cladogram =
      '<table class="clade"><tr><td>'.repeat(20) + "Anura" + "</td></tr></table>".repeat(20)
    mockParse.mockReturnValueOnce({ content: `<article><p>Frogs</p>${cladogram}</article>` })
    const { getOrCreateWebPageContext } = await loadModule()

    await getOrCreateWebPageContext()

    const markdownSource = String(mockCreateMarkdownContent.mock.lastCall?.[0])
    expect(markdownSource.match(/<table/g)).toHaveLength(1)
    expect(markdownSource).toContain("Anura")
  })

  it("reads webpage description from meta tags", async () => {
    document.head.innerHTML = `<meta name="description" content="  Article   description  ">`
    const { getOrCreateWebPageContext } = await loadModule()

    const result = await getOrCreateWebPageContext()

    expect(result?.webDescription).toBe("Article description")
  })

  it("uses the page's own title for a context built while the tab shows its translation", async () => {
    const { getOrCreateWebPageContext } = await loadModule()
    const { setAppliedDocumentTitleTranslation } = await import("@/utils/content/document-title")

    await getOrCreateWebPageContext()

    // Page translation swapped the tab title, then an SPA navigation changed
    // the URL before the router set the next title, which rebuilds the context.
    setAppliedDocumentTitleTranslation("Original Title", "Translated Browser Title")
    document.title = "Translated Browser Title"
    window.history.replaceState({}, "", "/article-2")

    const rebuilt = await getOrCreateWebPageContext()

    expect(mockDefuddleConstructor).toHaveBeenCalledTimes(2)
    expect(rebuilt?.webTitle).toBe("Original Title")
  })

  it("keeps the context across an in-page anchor jump", async () => {
    document.body.innerHTML = `<main>Page body</main><h2 id="far">Far section</h2>`
    const { getOrCreateWebPageContext } = await loadModule()

    const first = await getOrCreateWebPageContext()

    // By now the page holds its translations; re-reading it would change the content.
    document.body.innerHTML += "<p>Translated paragraph</p>"
    mockCreateMarkdownContent.mockReturnValueOnce("# Page body with translations")
    window.history.replaceState({}, "", "/article#far")

    const second = await getOrCreateWebPageContext()

    expect(mockDefuddleConstructor).toHaveBeenCalledTimes(1)
    expect(second).toEqual({ ...first, url: window.location.href })
  })

  it("matches a percent-encoded anchor to its element", async () => {
    document.body.innerHTML = `<main>Page body</main><h2 id="历史">History</h2>`
    const { getOrCreateWebPageContext } = await loadModule()

    await getOrCreateWebPageContext()
    window.history.replaceState({}, "", "/article#历史")

    expect(window.location.href).toContain("#%E5%8E%86%E5%8F%B2")
    await getOrCreateWebPageContext()
    expect(mockDefuddleConstructor).toHaveBeenCalledTimes(1)
  })

  it("rebuilds the context when a hash route changes", async () => {
    const { getOrCreateWebPageContext } = await loadModule()

    await getOrCreateWebPageContext()
    window.history.replaceState({}, "", "/article#/settings")
    await getOrCreateWebPageContext()

    // Leaving the route for the bare URL is a route change too.
    window.history.replaceState({}, "", "/article")
    await getOrCreateWebPageContext()

    expect(mockDefuddleConstructor).toHaveBeenCalledTimes(3)
  })

  it("refreshes the cached title and content after the URL changes", async () => {
    const { getOrCreateWebPageContext } = await loadModule()

    const first = await getOrCreateWebPageContext()

    document.title = "Next Article Title"
    document.body.innerHTML = "<main>Next article body</main>"
    mockCreateMarkdownContent.mockReturnValueOnce("## Next readable page body")
    window.history.replaceState({}, "", "/article-2")

    const second = await getOrCreateWebPageContext()

    expect(first?.webTitle).toBe("Original Title")
    expect(second?.webTitle).toBe("Next Article Title")
    expect(second?.webContent).toBeTruthy()
    expect(second?.webContent).not.toBe(first?.webContent)
  })

  it("truncates webpage content to the shared limit when caching a new URL", async () => {
    const { getOrCreateWebPageContext } = await loadModule()

    const longContent = "x".repeat(2100)
    document.body.innerHTML = `<main>${longContent}</main>`
    mockCreateMarkdownContent.mockReturnValueOnce(longContent)

    const result = await getOrCreateWebPageContext()

    expect(result?.webContent).toHaveLength(2000)
    expect(result?.webContent).toBe(longContent.slice(0, 2000))
  })

  it("drops an emoji the content limit would split in half", async () => {
    const { getOrCreateWebPageContext } = await loadModule()

    const longContent = `${"x".repeat(1999)}😀${"y".repeat(100)}`
    mockCreateMarkdownContent.mockReturnValueOnce(longContent)

    const result = await getOrCreateWebPageContext()

    expect(result?.webContent).toBe("x".repeat(1999))
  })

  it("falls back to body text when Defuddle parsing fails", async () => {
    mockParse.mockImplementationOnce(() => {
      throw new Error("parse failed")
    })
    document.body.innerHTML = "<main>Fallback body text</main>"
    const { getOrCreateWebPageContext } = await loadModule()
    // loadModule resets modules; capture the logger copy the fresh module uses.
    const { captureLogs, loggedError, logRecord } = await import("@/utils/logging/testing")
    const logs = captureLogs()

    const result = await getOrCreateWebPageContext()

    expect(result?.webContent).toBe("Fallback body text")
    expect(logs).toContainEqual(
      logRecord("warn", "Defuddle parsing failed, falling back to body text", {
        error: loggedError("parse failed"),
      }),
    )
  })
})

describe("extractPageMarkdown without page translation", () => {
  const WRAPPER = `<span class="notranslate read-frog-translated-content-wrapper">`

  /** The document Defuddle was given to parse. */
  const parsedDocument = () => mockDefuddleConstructor.mock.lastCall?.[0] as Document

  beforeEach(() => {
    mockDefuddleConstructor.mockReset()
    mockCreateMarkdownContent.mockReset()
    mockParse.mockReset()

    mockParse.mockReturnValue({ content: "<p>Readable page body</p>" })
    mockCreateMarkdownContent.mockReturnValue("Readable page body")

    document.head.innerHTML = ""
    document.title = "Original Title"
    document.body.innerHTML = "<main><p>Page body</p></main>"
    window.history.replaceState({}, "", "/article")
    delete window.__READ_FROG_TRANSLATED_DOCUMENT_TITLE__
    delete window.__READ_FROG_RESTORE_SOURCE_IN_COPY__
  })

  it("parses a page that page translation has left nothing on as it stands", async () => {
    const restore = vi.fn<(live: Node, copy: Node) => void>()
    window.__READ_FROG_RESTORE_SOURCE_IN_COPY__ = restore
    const { extractPageMarkdown } = await loadModule()

    await extractPageMarkdown(100, { withoutPageTranslation: true })

    expect(mockDefuddleConstructor).toHaveBeenCalledWith(document, {
      url: window.location.href,
      useAsync: false,
    })
    expect(restore).not.toHaveBeenCalled()
  })

  it("takes every translation wrapper out of what is parsed, and none off the page", async () => {
    document.body.innerHTML = `<main><p>Page body${WRAPPER}<br><span>页面正文</span></span></p><p>Next${WRAPPER}<span class="read-frog-spinner"></span></span></p></main>`
    const shown = document.body.innerHTML
    const { extractPageMarkdown } = await loadModule()

    await extractPageMarkdown(100, { withoutPageTranslation: true })

    expect(parsedDocument().body.innerHTML).toBe("<main><p>Page body</p><p>Next</p></main>")
    expect(document.body.innerHTML).toBe(shown)
  })

  it("leaves the translations in for a caller that reads the page as it stands", async () => {
    document.body.innerHTML = `<main><p>Page body${WRAPPER}页面正文</span></p></main>`
    const { extractPageMarkdown } = await loadModule()

    await extractPageMarkdown(100)

    expect(parsedDocument().body.innerHTML).toBe(document.body.innerHTML)
  })

  it("has the content runtime put the page's own text back in a copy that no window holds", async () => {
    document.body.innerHTML = `<main><p data-read-frog-translation-only="">页面正文</p>${WRAPPER}译文</span></main>`
    let given: { live: Node; pairsOff: boolean; view: Window | null | undefined } | undefined
    window.__READ_FROG_RESTORE_SOURCE_IN_COPY__ = (live, copy) => {
      given = {
        live,
        // Node for node the page still, wrappers and all: the two are walked together.
        pairsOff: copy !== live && copy.isEqualNode(live),
        view: copy.ownerDocument?.defaultView,
      }
      ;(copy as Element).querySelector("p")!.textContent = "Page body"
    }
    const { extractPageMarkdown } = await loadModule()

    await extractPageMarkdown(100, { withoutPageTranslation: true })

    expect(given).toEqual({ live: document.documentElement, pairsOff: true, view: null })
    expect(parsedDocument().body.innerHTML).toBe(
      `<main><p data-read-frog-translation-only="">Page body</p></main>`,
    )
    expect(document.querySelector("p")!.textContent).toBe("页面正文")
  })

  it("still takes the wrappers out when the content runtime fails to put the text back", async () => {
    document.body.innerHTML = `<main><p>Page body${WRAPPER}页面正文</span></p></main>`
    window.__READ_FROG_RESTORE_SOURCE_IN_COPY__ = () => {
      throw new Error("restore failed")
    }
    const { extractPageMarkdown } = await loadModule()
    const { captureLogs, loggedError, logRecord } = await import("@/utils/logging/testing")
    const logs = captureLogs()

    await extractPageMarkdown(100, { withoutPageTranslation: true })

    expect(parsedDocument().body.innerHTML).toBe("<main><p>Page body</p></main>")
    expect(logs).toContainEqual(
      logRecord("warn", "Failed to put the page's own text back in its copy", {
        error: loggedError("restore failed"),
      }),
    )
  })

  // After an extension update a script injected into the tab runs in a new world, which on
  // Chrome has no restore set, on a page the runtime that is gone has left its translations on.
  it("reads a translation in place of the text it displaced when nothing puts that back", async () => {
    const only = `<span class="notranslate read-frog-translated-content-wrapper" data-read-frog-translation-mode="translationOnly">`
    const bilingual = `<span class="notranslate read-frog-translated-content-wrapper" data-read-frog-translation-mode="bilingual">`
    document.body.innerHTML =
      `<main><p>Page body${bilingual}页面正文</span></p><p>${only}只剩译文的一段</span></p>` +
      `<p>Still waiting${only}<span class="read-frog-spinner"></span></span></p>` +
      `<p>Failed${only}<span class="read-frog-translation-error-container"></span></span></p></main>`
    const { extractPageMarkdown } = await loadModule()

    await extractPageMarkdown(100, { withoutPageTranslation: true })

    expect(parsedDocument().body.innerHTML).toBe(
      `<main><p>Page body</p><p>${only}只剩译文的一段</span></p><p>Still waiting</p><p>Failed</p></main>`,
    )
  })

  it("gives the page's own title while the tab shows its translation", async () => {
    const { extractPageMarkdown } = await loadModule()
    const { setAppliedDocumentTitleTranslation } = await import("@/utils/content/document-title")
    setAppliedDocumentTitleTranslation("Original Title", "译文标题")
    document.title = "译文标题"

    await extractPageMarkdown(100, { withoutPageTranslation: true })
    expect(parsedDocument().title).toBe("Original Title")

    await extractPageMarkdown(100)
    expect(parsedDocument().title).toBe("译文标题")
  })

  it("falls back to the body text without the translations when Defuddle parsing fails", async () => {
    mockParse.mockImplementationOnce(() => {
      throw new Error("parse failed")
    })
    document.body.innerHTML = `<main>Fallback body text${WRAPPER}备用正文</span></main>`
    const { extractPageMarkdown } = await loadModule()

    expect(await extractPageMarkdown(100, { withoutPageTranslation: true })).toBe(
      "Fallback body text",
    )
  })
})
