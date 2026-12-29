import { afterEach, describe, expect, it, vi } from "vitest"
import { ensureOffscreenDocument } from "../offscreen-document"

interface CreateOptions {
  url: string
  reasons: string[]
  justification: string
}

/** Chrome's API, with an offscreen document already open or not. */
function fakeChrome(open: boolean) {
  const getContexts = vi.fn<(filter: unknown) => Promise<{ contextType: string }[]>>(async () =>
    open ? [{ contextType: "OFFSCREEN_DOCUMENT" }] : [],
  )
  const createDocument = vi.fn<(options: CreateOptions) => Promise<void>>(async () => {})
  ;(globalThis as { chrome?: unknown }).chrome = {
    runtime: { getContexts },
    offscreen: { createDocument },
  }
  return { getContexts, createDocument }
}

afterEach(() => {
  ;(globalThis as { chrome?: unknown }).chrome = undefined
})

describe("ensureOffscreenDocument", () => {
  it("creates the document for the reason of whatever needs it first", async () => {
    const { createDocument } = fakeChrome(false)
    await ensureOffscreenDocument("DOM_PARSER")

    expect(createDocument).toHaveBeenCalledOnce()
    expect(createDocument.mock.calls[0]![0]).toMatchObject({
      url: "/offscreen.html",
      reasons: ["DOM_PARSER"],
    })
    expect(createDocument.mock.calls[0]![0].justification).toMatch(/Chat/)
  })

  // Chrome allows one: read-aloud's is parsed in as it is.
  it("uses the document that is open, whoever opened it", async () => {
    const { createDocument } = fakeChrome(true)
    await ensureOffscreenDocument("DOM_PARSER")
    expect(createDocument).not.toHaveBeenCalled()
  })

  it("creates it once for callers that ask at the same time", async () => {
    const { createDocument } = fakeChrome(false)
    await Promise.all([
      ensureOffscreenDocument("DOM_PARSER"),
      ensureOffscreenDocument("AUDIO_PLAYBACK"),
    ])
    expect(createDocument).toHaveBeenCalledOnce()
  })

  it("takes a document another caller just created as open", async () => {
    const { createDocument } = fakeChrome(false)
    createDocument.mockRejectedValueOnce(
      new Error("Only a single offscreen document may be created."),
    )
    await expect(ensureOffscreenDocument("DOM_PARSER")).resolves.toBeUndefined()
  })
})
