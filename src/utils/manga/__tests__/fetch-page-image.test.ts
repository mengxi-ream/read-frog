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
