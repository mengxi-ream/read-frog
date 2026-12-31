import type { WhileLetRead } from "../fetch-page-image"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fetchPageImage } from "../fetch-page-image"

const PICTURE = "https://img.manga.example/c1/1.jpg"

/** A server that sends a piece of the file every `every` ms, or falls silent after `pieces`. */
function serverSending(pieces: number, every: number, ends = true) {
  return vi.fn<typeof fetch>(async (_url, init) => {
    const body = new ReadableStream({
      async start(controller) {
        init?.signal?.addEventListener("abort", () => controller.error(init.signal!.reason))
        for (let piece = 0; piece < pieces; piece++) {
          await new Promise((resolve) => setTimeout(resolve, every))
          controller.enqueue(new TextEncoder().encode("ab"))
        }
        if (ends) controller.close()
      },
    })
    return new Response(body)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("a picture's file", () => {
  it("is waited for as long as more of it comes", async () => {
    const file = fetchPageImage(PICTURE, serverSending(10, 20_000))
    await vi.advanceTimersByTimeAsync(200_000)
    expect(await (await file).text()).toBe("ab".repeat(10))
  })

  it("is given up once its server fell silent halfway, and asked for only once", async () => {
    const server = serverSending(2, 20_000, false)
    const settled = vi.fn<() => void>()
    const file = fetchPageImage(PICTURE, server)
    file.catch(settled)
    await vi.advanceTimersByTimeAsync(69_000)
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    await expect(file).rejects.toThrow("aborted")
    expect(server).toHaveBeenCalledTimes(1)
  })

  it("isn't what a server answers that has none", async () => {
    const missing = vi.fn<typeof fetch>(async () => new Response("Not found", { status: 404 }))
    await expect(fetchPageImage(PICTURE, missing)).rejects.toThrow("404")
  })
})

describe("a picture whose server doesn't let the page read it", () => {
  /** The browser keeps the answer from the page, unless it is let read it. */
  let mayRead = false
  const server = vi.fn<typeof fetch>()
  const letting = vi.fn<WhileLetRead>(async (_url, ask) => {
    mayRead = true
    try {
      return await ask()
    } finally {
      mayRead = false
    }
  })
  const credentials = () => server.mock.calls.map(([, init]) => init?.credentials)

  beforeEach(() => {
    mayRead = false
    server.mockReset().mockImplementation(async () => {
      if (!mayRead) throw new TypeError("Failed to fetch")
      return new Response("the picture")
    })
    letting.mockClear()
  })

  it("is asked for again, with the page let read it", async () => {
    expect(await (await fetchPageImage(PICTURE, server, letting)).text()).toBe("the picture")
    expect(credentials()).toEqual(["include", "include"])
  })

  it("is asked for without cookies when the page can't be let", async () => {
    letting.mockResolvedValueOnce(null)
    await expect(fetchPageImage(PICTURE, server, letting)).rejects.toThrow("Failed to fetch")
    expect(credentials()).toEqual(["include", "omit"])
  })

  // One that redirects, to a server that lets every origin read.
  it("is asked for without cookies when the leave did nothing for it", async () => {
    server.mockImplementation(async (_url, init) => {
      if (init?.credentials === "include") throw new TypeError("Failed to fetch")
      return new Response("the picture")
    })
    expect(await (await fetchPageImage(PICTURE, server, letting)).text()).toBe("the picture")
    expect(credentials()).toEqual(["include", "include", "omit"])
  })

  it("needs no leave where the page can read it", async () => {
    mayRead = true
    await fetchPageImage(PICTURE, server, letting)
    expect(letting).not.toHaveBeenCalled()
  })

  it("needs none any more once its server was silent for too long", async () => {
    const silent = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason as Error))
        }),
    )
    const file = fetchPageImage(PICTURE, silent, letting)
    file.catch(() => {})
    await vi.advanceTimersByTimeAsync(30_000)
    await expect(file).rejects.toThrow("aborted")
    expect(letting).not.toHaveBeenCalled()
    expect(silent).toHaveBeenCalledTimes(1)
  })
})
