import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { MANGA_CANVAS_MATCHES } from "@/utils/manga/canvas-sites"

const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

let registered: { id: string; matches?: string[] }[]
const executeScript = vi.fn<(injection: { target: { tabId: number } }) => Promise<unknown>>()

/** The background as it starts, and what the server says of the account from then on. */
async function start() {
  vi.resetModules()
  const { setupMangaCanvasRecorder } = await import("../canvas-recorder")
  const { keepMangaAccess } = await import("../access")
  setupMangaCanvasRecorder()
  await settled()
  return async (allowed: boolean) => {
    await keepMangaAccess(allowed, "session-1")
    await settled()
  }
}

beforeEach(() => {
  fakeBrowser.reset()
  registered = []
  executeScript.mockReset()
  executeScript.mockResolvedValue([])
  Object.assign(fakeBrowser, {
    scripting: {
      getRegisteredContentScripts: async () => registered,
      registerContentScripts: async (scripts: typeof registered) => {
        registered.push(...scripts)
      },
      unregisterContentScripts: async () => {
        registered = []
      },
      executeScript,
    },
  })
  vi.spyOn(fakeBrowser.tabs, "query").mockResolvedValue([{ id: 7 }, { id: 9 }] as never)
})

describe("the canvas recorder", () => {
  // A script registered now runs in pages loaded from now on: the reader is on a chapter as the
  // server is asked, and its manga button is there at once.
  it("comes to the canvas sites already open once the account is let in, once", async () => {
    // One of the tabs is asleep: that keeps the recorder from no other.
    executeScript.mockRejectedValueOnce(new Error("The tab is discarded"))
    const serverSays = await start()
    await serverSays(false)
    expect(registered).toEqual([])
    expect(executeScript).not.toHaveBeenCalled()

    await serverSays(true)
    expect(registered).toHaveLength(1)
    expect(fakeBrowser.tabs.query).toHaveBeenCalledWith({ url: MANGA_CANVAS_MATCHES })
    expect(executeScript.mock.calls.map(([injection]) => injection)).toEqual(
      [7, 9].map((tabId) => ({
        target: { tabId },
        files: ["/content-scripts/manga-canvas.js"],
        world: "MAIN",
      })),
    )

    // Asked again an hour later.
    await serverSays(true)
    expect(executeScript).toHaveBeenCalledTimes(2)
  })

  it("goes once the account is let in no more", async () => {
    const serverSays = await start()
    await serverSays(true)
    await serverSays(false)
    expect(registered).toEqual([])
  })

  // The browser forgets it as the extension updates.
  it("is back after an update before any page has asked", async () => {
    const serverSays = await start()
    await serverSays(true)
    registered = []
    await start()
    expect(registered).toHaveLength(1)
  })
})
