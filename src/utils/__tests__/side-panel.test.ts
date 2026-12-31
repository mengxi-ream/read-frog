import { afterEach, describe, expect, it, vi } from "vitest"
import { hasSidePanel, isSidePanelEnabled } from "@/utils/side-panel"

const CHROME_158 =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
const CHROME_109 =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/109.0.0.0 Safari/537.36"
const EDGE_ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 EdgA/158.0.0.0"
const FIREFOX_ANDROID = "Mozilla/5.0 (Android 15; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0"
const FIREFOX =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0"
const SAFARI_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15"
const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1"

function browserAt(
  build: "chrome" | "edge" | "firefox" | "safari",
  userAgent: string,
  extra: { userAgentData?: object; maxTouchPoints?: number; platform?: string } = {},
) {
  vi.stubEnv("BROWSER", build)
  vi.stubGlobal("navigator", {
    userAgent,
    userAgentData: extra.userAgentData,
    maxTouchPoints: extra.maxTouchPoints ?? 0,
    platform: extra.platform ?? "",
  })
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("hasSidePanel", () => {
  it("is true on every desktop browser, with a panel of its own or not", () => {
    for (const [build, userAgent] of [
      ["chrome", CHROME_158],
      ["chrome", CHROME_109],
      ["firefox", FIREFOX],
      ["safari", SAFARI_MAC],
    ] as const) {
      browserAt(build, userAgent)
      expect(hasSidePanel(), `${build} ${userAgent}`).toBe(true)
    }
  })

  it("is false on Android, where Edge's open() succeeds and shows nothing", () => {
    browserAt("edge", EDGE_ANDROID)
    expect(hasSidePanel()).toBe(false)
    browserAt("chrome", CHROME_158, { userAgentData: { mobile: true } })
    expect(hasSidePanel()).toBe(false)
    browserAt("firefox", FIREFOX_ANDROID)
    expect(hasSidePanel()).toBe(false)
  })

  it("is false on Android in a tab that asks for the desktop site, as Linux does", () => {
    const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko)"
    const edge = `${LINUX} Chrome/159.0.0.0 Safari/537.36 Edg/159.0.4402.85`
    const firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0"
    const userAgentData = { mobile: false, platform: "Linux" }
    const phone = { maxTouchPoints: 5, platform: "Linux armv81" }

    browserAt("edge", edge, { ...phone, userAgentData })
    expect(hasSidePanel()).toBe(false)
    browserAt("firefox", firefox, phone)
    expect(hasSidePanel()).toBe(false)

    for (const platform of ["Linux x86_64", "Linux aarch64"]) {
      browserAt("firefox", firefox, { maxTouchPoints: 10, platform })
      expect(hasSidePanel(), `a laptop with a touch screen, ${platform}`).toBe(true)
    }
  })

  it("is false on an iPhone, and on an iPad, which says it is a Mac", () => {
    browserAt("safari", SAFARI_IPHONE)
    expect(hasSidePanel()).toBe(false)
    browserAt("safari", SAFARI_MAC, { maxTouchPoints: 5 })
    expect(hasSidePanel()).toBe(false)
  })
})

describe("isSidePanelEnabled", () => {
  it("follows simple mode's switch where the panel can show", () => {
    browserAt("firefox", FIREFOX)
    expect(isSidePanelEnabled({ sidePanel: { enabled: true, followSelection: false } })).toBe(true)
    expect(isSidePanelEnabled({ sidePanel: { enabled: false, followSelection: false } })).toBe(
      false,
    )
    browserAt("chrome", CHROME_158, { userAgentData: { mobile: true } })
    expect(isSidePanelEnabled({ sidePanel: { enabled: true, followSelection: false } })).toBe(false)
  })
})
