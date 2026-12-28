// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { runContentLoader } from "@/utils/content-runtime/loader"
import { CONTENT_RUNTIME_PARTS_WINDOW_KEY } from "@/utils/content-runtime/parts"
import loader from "../loader.content"

vi.mock("@/utils/content-runtime/loader", () => ({
  runContentLoader: vi.fn<typeof runContentLoader>(),
}))

function runLoader() {
  return (loader as { main: () => Promise<void> }).main()
}

/** An iframe with nothing to read in it yet, whose loader is asked for `parts`. */
function enterEmptyIframe(parts: string[]) {
  const iframe = document.createElement("iframe")
  document.body.append(iframe)
  vi.stubGlobal("window", iframe.contentWindow)
  vi.stubGlobal(CONTENT_RUNTIME_PARTS_WINDOW_KEY, parts)
  return iframe.contentDocument!
}

describe("loader content script", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(runContentLoader).mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it("loads page translation into an iframe once there is something to read", async () => {
    const frameDocument = enterEmptyIframe(["host"])
    // Must be done before the iframe is readable: the background waits for it.
    await runLoader()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(runContentLoader).not.toHaveBeenCalled()

    frameDocument.body.textContent = "Late text"
    await vi.advanceTimersByTimeAsync(1_000)
    expect(runContentLoader).toHaveBeenCalledWith(["host"])
  })

  it("does not wait in an iframe that gets the selection toolbar too", async () => {
    enterEmptyIframe(["host", "selection"])
    await runLoader()

    expect(runContentLoader).toHaveBeenCalledWith(["host", "selection"])
  })

  it("does not wait in the page itself", async () => {
    await runLoader()

    expect(runContentLoader).toHaveBeenCalledWith(["host", "selection", "side"])
  })
})
