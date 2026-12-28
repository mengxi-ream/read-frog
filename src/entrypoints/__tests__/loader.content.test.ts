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

/** Runs in an iframe whose loader is asked for `parts`. Returns what gives it a size later. */
function enterIframe(parts: string[], { hasSize }: { hasSize: boolean }) {
  const iframe = document.createElement("iframe")
  document.body.append(iframe)
  const frame = iframe.contentWindow!
  const size = Object.assign(new EventTarget(), { matches: hasSize })
  frame.matchMedia = () => size as unknown as MediaQueryList
  vi.stubGlobal("window", frame)
  vi.stubGlobal(CONTENT_RUNTIME_PARTS_WINDOW_KEY, parts)
  return () => size.dispatchEvent(new Event("change"))
}

describe("loader content script", () => {
  beforeEach(() => {
    vi.mocked(runContentLoader).mockClear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it("loads nothing into an iframe without a size until it has one", async () => {
    const giveSize = enterIframe(["host"], { hasSize: false })
    // Must be done by then: the background waits for it.
    await runLoader()
    expect(runContentLoader).not.toHaveBeenCalled()

    giveSize()
    expect(runContentLoader).toHaveBeenCalledExactlyOnceWith(["host"])
  })

  it("loads what was asked for into an iframe with a size", async () => {
    enterIframe(["host", "selection"], { hasSize: true })
    await runLoader()

    expect(runContentLoader).toHaveBeenCalledExactlyOnceWith(["host", "selection"])
  })

  it("loads the page parts into the page itself", async () => {
    await runLoader()

    expect(runContentLoader).toHaveBeenCalledExactlyOnceWith(["host", "selection", "side"])
  })
})
