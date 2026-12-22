import type { Config } from "@/types/config/config"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { MANGA_CANVAS_MATCHES } from "@/utils/manga/canvas-sites"

const withBeta = (manga: boolean): Config => ({
  ...DEFAULT_CONFIG,
  betaExperience: { ...DEFAULT_CONFIG.betaExperience, manga },
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

let registered: { id: string; matches?: string[] }[]
const executeScript = vi.fn<(injection: { target: { tabId: number } }) => Promise<unknown>>()

beforeEach(() => {
  vi.resetModules()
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
})

describe("the canvas recorder", () => {
  // A script registered now runs in pages loaded from now on: the reader comes back to a tab
  // they had open, and its manga button is there at once.
  it("comes to the canvas sites already open when the Beta is turned on, once", async () => {
    vi.spyOn(fakeBrowser.tabs, "query").mockImplementation(async ({ url } = {}) => {
      expect(url).toEqual(MANGA_CANVAS_MATCHES)
      return [{ id: 7 }, { id: 9 }] as never
    })
    // One of the tabs is asleep: that keeps the recorder from no other.
    executeScript.mockRejectedValueOnce(new Error("The tab is discarded"))
    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, withBeta(false))
    const { setupMangaCanvasRecorder } = await import("../canvas-recorder")
    setupMangaCanvasRecorder()
    await settled()
    expect(registered).toEqual([])
    expect(executeScript).not.toHaveBeenCalled()

    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, withBeta(true))
    await settled()
    expect(registered).toHaveLength(1)
    expect(executeScript.mock.calls.map(([injection]) => injection)).toEqual(
      [7, 9].map((tabId) => ({
        target: { tabId },
        files: ["/content-scripts/manga-canvas.js"],
        world: "MAIN",
      })),
    )

    // Another setting changed.
    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, { ...withBeta(true), theme: "dark" })
    await settled()
    expect(executeScript).toHaveBeenCalledTimes(2)
  })
})
