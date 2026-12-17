import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { hasSidePanel } from "@/utils/side-panel"

const CHROME_158 =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
const CHROME_109 =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/109.0.0.0 Safari/537.36"
const EDGE_ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 EdgA/158.0.0.0"
const FIREFOX_ANDROID = "Mozilla/5.0 (Android 15; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0"
const FIREFOX =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0"

function browserAt(
  build: "chrome" | "edge" | "firefox" | "safari",
  userAgent: string,
  extra: { userAgentData?: object; sidePanel?: object; tabs?: object } = {},
) {
  vi.stubEnv("BROWSER", build)
  vi.stubGlobal("navigator", { userAgent, userAgentData: extra.userAgentData })
  vi.stubGlobal("chrome", { sidePanel: extra.sidePanel, tabs: extra.tabs })
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("hasSidePanel", () => {
  it("is true in a content script of a Chromium browser that has sidePanel.open", () => {
    browserAt("chrome", CHROME_158)
    expect(hasSidePanel()).toBe(true)
  })

  it("is false in Chromium browsers older than 116, from a content script or an extension page", () => {
    browserAt("chrome", CHROME_109)
    expect(hasSidePanel()).toBe(false)
    browserAt("chrome", CHROME_158, {
      userAgentData: { brands: [{ brand: "Chromium", version: "114" }], mobile: false },
    })
    expect(hasSidePanel()).toBe(false)
    browserAt("chrome", CHROME_158, { sidePanel: { setOptions: () => {} } })
    expect(hasSidePanel()).toBe(false)
  })

  it("believes the API where an extension page can see it", () => {
    browserAt("chrome", CHROME_109, { sidePanel: { open: () => {} } })
    expect(hasSidePanel()).toBe(true)
    // Opera before 135 reports a recent Chromium and has no `chrome.sidePanel`.
    browserAt("chrome", CHROME_158, { tabs: {} })
    expect(hasSidePanel()).toBe(false)
  })

  it("is false on Android, where Edge's open() succeeds and shows nothing", () => {
    browserAt("edge", EDGE_ANDROID, { sidePanel: { open: () => {} } })
    expect(hasSidePanel()).toBe(false)
    browserAt("chrome", CHROME_158, {
      userAgentData: { brands: [{ brand: "Chromium", version: "158" }], mobile: true },
    })
    expect(hasSidePanel()).toBe(false)
    browserAt("firefox", FIREFOX_ANDROID)
    expect(hasSidePanel()).toBe(false)
  })

  it("is true in Firefox on the desktop and false in Safari", () => {
    browserAt("firefox", FIREFOX)
    expect(hasSidePanel()).toBe(true)
    browserAt("safari", CHROME_158)
    expect(hasSidePanel()).toBe(false)
  })

  it("counts a Chromium browser it cannot place as having one", () => {
    browserAt("chrome", "Node.js/24")
    expect(hasSidePanel()).toBe(true)
  })
})

describe("what the background tells a page about its tab", () => {
  async function pageTold(support: string) {
    vi.resetModules()
    const sendMessage = vi
      .fn<(type: string, data: unknown) => Promise<string>>()
      .mockResolvedValue(support)
    vi.doMock("@/utils/message", () => ({ sendMessage }))
    onTestFinished(() => {
      vi.doUnmock("@/utils/message")
    })
    browserAt("chrome", CHROME_158)
    const sidePanel = await import("@/utils/side-panel")
    const { askWhetherPageCanShowSidePanel } = await import("@/utils/side-panel-page")
    expect(sidePanel.hasSidePanel()).toBe(true)
    askWhetherPageCanShowSidePanel()
    askWhetherPageCanShowSidePanel()
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1))
    expect(sendMessage).toHaveBeenCalledWith("getTabSidePanelSupport", undefined)
    await Promise.resolve()
    return sidePanel
  }

  it("keeps the panel where the tab is in a normal window", async () => {
    const sidePanel = await pageTold("yes")
    expect(sidePanel.hasSidePanel()).toBe(true)
    expect(sidePanel.canSidePanelOpenHere()).toBe(true)
  })

  it("leaves the browser its panel, but not this tab, in a popup window", async () => {
    const sidePanel = await pageTold("not-browser-window")
    await vi.waitFor(() => expect(sidePanel.canSidePanelOpenHere()).toBe(false))
    expect(sidePanel.hasSidePanel()).toBe(true)
  })

  it("has no panel where the browser has no API for it, as Opera before 135", async () => {
    const sidePanel = await pageTold("no-side-panel")
    await vi.waitFor(() => expect(sidePanel.hasSidePanel()).toBe(false))
  })
})
