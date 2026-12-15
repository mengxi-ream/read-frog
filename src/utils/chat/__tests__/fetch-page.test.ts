import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fetchWebPage, READ_URL_MAX_BYTES, READ_URL_TIMEOUT_MS, ReadUrlError } from "../fetch-page"

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>

function answer(
  body: BodyInit | null,
  { url = "https://example.com/page", status = 200, contentType = "text/html" } = {},
): Response {
  const response = new Response(body, {
    status,
    headers: contentType ? { "content-type": contentType } : {},
  })
  // A response that came through `fetch` knows where it ended up.
  Object.defineProperty(response, "url", { value: url })
  return response
}

let fetchMock: FetchMock

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function failureOf(promise: Promise<unknown>): Promise<ReadUrlError> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(ReadUrlError)
  return error as ReadUrlError
}

describe("fetchWebPage", () => {
  it("reads a page without the user's cookies, to where it led", async () => {
    fetchMock.mockResolvedValue(
      answer("<html><title>Frogs</title></html>", { url: "https://example.com/frogs/" }),
    )

    const page = await fetchWebPage("https://example.com/frogs")

    expect(page).toEqual({
      kind: "html",
      html: "<html><title>Frogs</title></html>",
      url: "https://example.com/frogs/",
    })
    const [requested, init] = fetchMock.mock.calls[0]!
    expect(requested).toBe("https://example.com/frogs")
    expect(init).toMatchObject({
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
    })
  })

  it("reads plain text, JSON and XML as text", async () => {
    for (const contentType of [
      "text/plain",
      "text/markdown",
      "application/json",
      "application/rss+xml",
    ]) {
      fetchMock.mockResolvedValueOnce(answer("frogs", { contentType }))
      expect(await fetchWebPage("https://example.com/a")).toMatchObject({
        kind: "text",
        text: "frogs",
      })
    }
  })

  it("tells a page by its markup when the server does not say what it sent", async () => {
    // As bytes: a string body would be given a type of text/plain.
    const bytes = (text: string) => new Uint8Array(Buffer.from(text, "utf8"))
    fetchMock.mockResolvedValueOnce(answer(bytes("<!DOCTYPE html><p>hi</p>"), { contentType: "" }))
    expect(await fetchWebPage("https://example.com/a")).toMatchObject({ kind: "html" })
    fetchMock.mockResolvedValueOnce(answer(bytes("just words"), { contentType: "" }))
    expect(await fetchWebPage("https://example.com/a")).toMatchObject({ kind: "text" })
    fetchMock.mockResolvedValueOnce(
      answer(bytes("<html><p>hi</p>"), { contentType: "application/octet-stream" }),
    )
    expect(await fetchWebPage("https://example.com/a")).toMatchObject({ kind: "html" })
  })

  it("does not read a PDF, an image or a download", async () => {
    for (const contentType of ["application/pdf", "image/png", "application/octet-stream"]) {
      fetchMock.mockResolvedValueOnce(answer("%PDF-1.7", { contentType }))
      const failure = await failureOf(fetchWebPage("https://example.com/a.pdf"))
      expect(failure.failure).toBe("type")
    }
  })

  it("decodes the page in the encoding the server names", async () => {
    // 青蛙 in GBK.
    const gbk = new Uint8Array([0xc7, 0xe0, 0xcd, 0xdc])
    fetchMock.mockResolvedValue(answer(gbk, { contentType: "text/html; charset=GBK" }))

    expect(await fetchWebPage("https://example.com/a")).toMatchObject({ html: "青蛙" })
  })

  it("decodes the page in the encoding its <meta> names when the server names none", async () => {
    // カエル in Shift_JIS.
    const sjis = [0x83, 0x4a, 0x83, 0x47, 0x83, 0x8b]
    const head = new TextEncoder().encode(`<html><head><meta charset="shift_jis"></head><body>`)
    fetchMock.mockResolvedValue(
      answer(new Uint8Array([...head, ...sjis]), { contentType: "text/html" }),
    )

    const page = await fetchWebPage("https://example.com/a")

    expect(page.kind === "html" && page.html.endsWith("カエル")).toBe(true)
  })

  it("reads the encoding a page's <meta> names when the server names one it does not know", async () => {
    // カエル in Shift_JIS.
    const sjis = [0x83, 0x4a, 0x83, 0x47, 0x83, 0x8b]
    const head = new TextEncoder().encode(`<html><head><meta charset="shift_jis"></head><body>`)
    fetchMock.mockResolvedValue(
      answer(new Uint8Array([...head, ...sjis]), { contentType: "text/html; charset=x-made-up" }),
    )

    const page = await fetchWebPage("https://example.com/a")

    expect(page.kind === "html" && page.html.endsWith("カエル")).toBe(true)
  })

  it("reads an encoding name it does not know as UTF-8", async () => {
    // As bytes: the TextEncoder the tests run with (vitest.setup.ts) writes only Latin-1.
    const utf8 = new Uint8Array(Buffer.from("café", "utf8"))
    fetchMock.mockResolvedValue(answer(utf8, { contentType: "text/plain; charset=x-made-up" }))
    expect(await fetchWebPage("https://example.com/a")).toMatchObject({ text: "café" })
  })

  it("reads no more than the most it reads of a page", async () => {
    const big = new Uint8Array(READ_URL_MAX_BYTES + 1024).fill(0x61)
    fetchMock.mockResolvedValue(answer(big, { contentType: "text/plain" }))

    const page = await fetchWebPage("https://example.com/a")

    expect(page.kind === "text" && page.text.length).toBe(READ_URL_MAX_BYTES)
  })

  it("does not go to the user's own network, before or after a redirect", async () => {
    expect((await failureOf(fetchWebPage("http://192.168.1.1/"))).failure).toBe("local")
    expect(fetchMock).not.toHaveBeenCalled()

    fetchMock.mockResolvedValue(answer("secret", { url: "http://localhost:8080/admin" }))
    expect((await failureOf(fetchWebPage("https://example.com/go"))).failure).toBe("local")
  })

  it("says what a page that is not there answered", async () => {
    fetchMock.mockResolvedValue(answer("Not found", { status: 404 }))

    const failure = await failureOf(fetchWebPage("https://example.com/missing"))

    expect(failure.failure).toBe("status")
    expect(failure.detail.status).toBe(404)
  })

  it("tells a page that could not be reached from one that took too long", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    expect((await failureOf(fetchWebPage("https://example.com/a"))).failure).toBe("network")

    vi.useFakeTimers()
    fetchMock.mockImplementationOnce(
      async (_input, init) =>
        await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))
        }),
    )
    const pending = failureOf(fetchWebPage("https://example.com/slow"))
    await vi.advanceTimersByTimeAsync(READ_URL_TIMEOUT_MS)
    expect((await pending).failure).toBe("timeout")
  })

  it("stops with the turn, and says nothing of it as the page's failure", async () => {
    const turn = new AbortController()
    fetchMock.mockImplementation(
      async (_input, init) =>
        await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          )
        }),
    )

    const pending = fetchWebPage("https://example.com/a", { signal: turn.signal })
    turn.abort()

    await expect(pending).rejects.not.toBeInstanceOf(ReadUrlError)
  })
})
