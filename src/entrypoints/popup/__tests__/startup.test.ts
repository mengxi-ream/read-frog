import type { Browser } from "wxt/browser"
import type { Config } from "@/types/config/config"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { configSchema } from "@/types/config/config"
import { CONFIG_SCHEMA_VERSION, DEFAULT_CONFIG } from "@/utils/constants/config"
import { sendMessage } from "@/utils/message"
import { setPageTranslationEnabled } from "@/utils/page-translation-state"
import { sitePatternForHost } from "@/utils/url-pattern"
import { readPopupStartupState } from "../startup"

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  onMessage: vi.fn<(...args: unknown[]) => void>(),
}))

const TAB = { id: 7, url: "https://example.com/articles/1" } as Browser.tabs.Tab

function storedConfig(): Config {
  const config = configSchema.parse(structuredClone(DEFAULT_CONFIG))
  config.uiLanguage = "ja"
  config.pageTranslation.page.autoTranslatePatterns = [sitePatternForHost("example.com")]
  config.siteControl.blacklistPatterns = [sitePatternForHost("example.com")]
  return config
}

beforeEach(async () => {
  fakeBrowser.reset()
  vi.restoreAllMocks()
  vi.mocked(sendMessage).mockReset()
  vi.mocked(sendMessage).mockResolvedValue({
    available: false,
    enabled: false,
    startsByItself: false,
    adapted: false,
  })
  await storage.setItem("local:config", storedConfig())
  await storage.setMeta("local:config", { schemaVersion: CONFIG_SCHEMA_VERSION })
  vi.spyOn(fakeBrowser.tabs, "query").mockResolvedValue([TAB] as any)
})

describe("readPopupStartupState", () => {
  it("reads the tab's state from storage, without a message the background would have to wake up for", async () => {
    await setPageTranslationEnabled(TAB.id!, true, TAB.url)
    await storage.setItem("local:popupModeSwitch", { variant: "test", exposed: false })
    await storage.setItem("local:extensionExperiments", {
      askedAt: 0,
      answered: true,
      running: { "popup-mode-switch": true },
    })
    const runtimeSend = vi.spyOn(fakeBrowser.runtime, "sendMessage")

    const state = await readPopupStartupState()

    expect(state).toMatchObject({
      isPageTranslated: true,
      isInPatterns: true,
      isInBlacklist: true,
      isInWhitelist: false,
      isIgnoreTab: false,
      popupModeSwitch: { variant: "test", running: true },
    })
    expect(state.config.uiLanguage).toBe("ja")
    // To the page, which answers for itself.
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith("getMangaTabState", undefined, {
      tabId: TAB.id,
      frameId: 0,
    })
    expect(runtimeSend).not.toHaveBeenCalled()
  })

  it.each([
    ["has said nothing yet", null],
    ["doesn't know the experiment", { askedAt: 0, answered: true, running: {} }],
    [
      "says it has stopped",
      { askedAt: 0, answered: true, running: { "popup-mode-switch": false } },
    ],
  ])("doesn't take the experiment as running when the API %s", async (_, answers) => {
    await storage.setItem("local:popupModeSwitch", { variant: "test", exposed: true })
    await storage.setItem("local:extensionExperiments", answers)

    const { popupModeSwitch } = await readPopupStartupState()

    expect(popupModeSwitch).toEqual({ variant: "test", running: false })
  })

  it("takes a tab it cannot read as no tab, and still reads the config", async () => {
    vi.spyOn(fakeBrowser.tabs, "query").mockRejectedValue(new Error("tabs unavailable"))

    const state = await readPopupStartupState()

    expect(state).toMatchObject({
      isPageTranslated: false,
      isInPatterns: false,
      isInBlacklist: false,
      isInWhitelist: false,
    })
    expect(state.config.uiLanguage).toBe("ja")
  })

  it("takes storage it cannot read as the defaults", async () => {
    vi.spyOn(fakeBrowser.storage.local, "get").mockRejectedValue(new Error("storage unavailable"))
    vi.spyOn(fakeBrowser.storage.session, "get").mockRejectedValue(new Error("storage unavailable"))

    const state = await readPopupStartupState()

    expect(state.config).toEqual(DEFAULT_CONFIG)
    expect(state.themeMode).toBe("system")
    expect(state.isPageTranslated).toBe(false)
    expect(state.popupModeSwitch).toBeNull()
  })
})

describe("whether the popup is on a manga page", () => {
  const MANGA = { available: true, enabled: false, startsByItself: true, adapted: false }
  const NO_MANGA = { available: false, enabled: false, startsByItself: false, adapted: false }

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** Starts the reads, and says after how many milliseconds the popup could draw, and what. */
  async function drawnAfter() {
    const from = Date.now()
    const drawn = readPopupStartupState().then(({ mangaTab }) => ({
      mangaTab,
      ms: Date.now() - from,
    }))
    await vi.advanceTimersByTimeAsync(5_000)
    return drawn
  }

  it("is in the popup's first drawing, from a page that takes a moment to answer", async () => {
    vi.mocked(sendMessage).mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(MANGA), 60)),
    )
    await expect(drawnAfter()).resolves.toEqual({ mangaTab: MANGA, ms: 60 })
  })

  it("doesn't hold the popup on a page Read Frog doesn't run in", async () => {
    vi.mocked(sendMessage).mockRejectedValue(new Error("Receiving end does not exist."))
    await expect(drawnAfter()).resolves.toEqual({ mangaTab: NO_MANGA, ms: 0 })
  })

  it.each<[string, () => Promise<any>]>([
    ["never answers", () => new Promise(() => {})],
    ["answers too late", () => new Promise((resolve) => setTimeout(() => resolve(MANGA), 400))],
    [
      "fails too late",
      () => new Promise((_, reject) => setTimeout(() => reject(new Error("Tab closed")), 400)),
    ],
  ])("holds the popup for 150 ms at most when the page %s", async (_, answer) => {
    vi.mocked(sendMessage).mockImplementation(answer)
    await expect(drawnAfter()).resolves.toEqual({ mangaTab: NO_MANGA, ms: 150 })
  })
})
