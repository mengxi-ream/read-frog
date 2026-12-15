import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parseFetchedHtml } from "../page-parser"

const mocks = vi.hoisted(() => ({
  ensureOffscreenDocument: vi.fn<(reason: string) => Promise<void>>(async () => {}),
  hasChromeOffscreenApi: vi.fn<() => boolean>(() => true),
  sendMessage: vi.fn<(type: string, data: unknown) => Promise<unknown>>(),
  htmlToReadablePage:
    vi.fn<
      (html: string, url: string, limit: number) => Promise<{ title: string; markdown: string }>
    >(),
}))

vi.mock("../../offscreen-document", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../offscreen-document")>()),
  ensureOffscreenDocument: mocks.ensureOffscreenDocument,
  hasChromeOffscreenApi: mocks.hasChromeOffscreenApi,
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))

vi.mock("@/utils/html-to-markdown", () => ({ htmlToReadablePage: mocks.htmlToReadablePage }))

const PAGE = { title: "Frogs", markdown: "The goliath frog is the largest frog." }

beforeEach(() => {
  mocks.ensureOffscreenDocument.mockClear()
  mocks.hasChromeOffscreenApi.mockReturnValue(true)
  mocks.sendMessage.mockReset()
  mocks.htmlToReadablePage.mockReset()
  vi.stubEnv("BROWSER", "chrome")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("parseFetchedHtml", () => {
  it("parses a page in Chrome's offscreen document, opened for parsing", async () => {
    mocks.sendMessage.mockResolvedValue(PAGE)

    await expect(parseFetchedHtml("<p>Frogs</p>", "https://example.com/")).resolves.toEqual(PAGE)
    expect(mocks.ensureOffscreenDocument).toHaveBeenCalledWith("DOM_PARSER")
    expect(mocks.sendMessage).toHaveBeenCalledWith("chatParseHtml", {
      html: "<p>Frogs</p>",
      url: "https://example.com/",
    })
    expect(mocks.htmlToReadablePage).not.toHaveBeenCalled()
  })

  // Read-aloud's document closes after 30 s without sound, which can be while a page waits.
  it("opens the document again, once, when it closed before it answered", async () => {
    mocks.sendMessage
      .mockRejectedValueOnce(
        new Error("Could not establish connection. Receiving end does not exist."),
      )
      .mockResolvedValueOnce(PAGE)
    await expect(parseFetchedHtml("<p>Frogs</p>", "https://example.com/")).resolves.toEqual(PAGE)
    expect(mocks.ensureOffscreenDocument).toHaveBeenCalledTimes(2)

    mocks.sendMessage
      .mockRejectedValueOnce(
        new Error(
          "A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received",
        ),
      )
      .mockRejectedValueOnce(new Error("Receiving end does not exist."))
    await expect(parseFetchedHtml("<p>Frogs</p>", "https://example.com/")).rejects.toThrow(
      "Receiving end does not exist.",
    )
    expect(mocks.sendMessage).toHaveBeenCalledTimes(4)
  })

  it("does not try again when the document failed to parse the page", async () => {
    mocks.sendMessage.mockRejectedValueOnce(new Error("Defuddle failed"))
    await expect(parseFetchedHtml("<p>Frogs</p>", "https://example.com/")).rejects.toThrow(
      "Defuddle failed",
    )
    expect(mocks.sendMessage).toHaveBeenCalledOnce()
  })

  it("says so in a browser with neither a DOM in its background nor an offscreen document", async () => {
    mocks.hasChromeOffscreenApi.mockReturnValue(false)
    await expect(parseFetchedHtml("<p>Frogs</p>", "https://example.com/")).rejects.toThrow(
      "no offscreen document",
    )
    expect(mocks.sendMessage).not.toHaveBeenCalled()
  })

  it("parses the page in Firefox's own background, which has a DOM", async () => {
    vi.stubEnv("BROWSER", "firefox")
    mocks.htmlToReadablePage.mockResolvedValue(PAGE)

    await expect(parseFetchedHtml("<p>Frogs</p>", "https://example.com/")).resolves.toEqual(PAGE)
    expect(mocks.htmlToReadablePage).toHaveBeenCalledWith(
      "<p>Frogs</p>",
      "https://example.com/",
      expect.any(Number),
    )
    expect(mocks.ensureOffscreenDocument).not.toHaveBeenCalled()
    expect(mocks.sendMessage).not.toHaveBeenCalled()
  })
})
