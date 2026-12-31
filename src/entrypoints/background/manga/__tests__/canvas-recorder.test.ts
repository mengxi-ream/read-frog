import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { MANGA_CANVAS_MATCHES } from "@/utils/manga/canvas-sites"

const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

let registered: { id: string; matches?: string[] }[]
const executeScript = vi.fn<(injection: { target: { tabId: number } }) => Promise<unknown>>()

const putInto = (tabId: number) => ({
  target: { tabId },
  files: ["/content-scripts/manga-canvas.js"],
  world: "MAIN",
})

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
    expect(executeScript.mock.calls).toEqual([[putInto(7)], [putInto(9)]])

    // Asked again an hour later.
    await serverSays(true)
    expect(executeScript).toHaveBeenCalledTimes(2)
  })

  // Going back, the browser may bring a chapter as it was before the account was let in.
  it("comes to a page that asks for it, on the canvas sites only", async () => {
    const { recordTab } = await import("../canvas-recorder")
    for (const tabId of [undefined, 5, 9]) await recordTab(tabId)
    expect(fakeBrowser.tabs.query).toHaveBeenCalledWith({ url: MANGA_CANVAS_MATCHES })
    expect(executeScript.mock.calls).toEqual([[putInto(9)]])
  })

  it("goes once the account is let in no more", async () => {
    const serverSays = await start()
    await serverSays(true)
    await serverSays(false)
    expect(registered).toEqual([])
  })

  it("goes while simple mode has manga translation off", async () => {
    const setMangaOn = async (enabled: boolean) => {
      await storage.setItem("local:config", {
        ...DEFAULT_CONFIG,
        manga: { ...DEFAULT_CONFIG.manga, enabled },
      })
      await settled()
    }
    const serverSays = await start()
    await serverSays(true)
    await setMangaOn(false)
    expect(registered).toEqual([])
    await serverSays(true)
    expect(registered).toEqual([])

    await setMangaOn(true)
    expect(registered).toHaveLength(1)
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
