import { afterEach, describe, expect, it, vi } from "vitest"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { isPhoneOrTablet, migrate } from "../../migration-scripts/v167-to-v168"

const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko)"
const EDGE_ANDROID = {
  userAgent:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36 EdgA/159.0.0.0",
}

const PHONES = {
  "Edge on Android": EDGE_ANDROID,
  "Edge on Android, by its client hints": {
    userAgent: LINUX,
    userAgentData: { mobile: true, platform: "Android" },
  },
  "Firefox on Android": {
    userAgent: "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0",
  },
  "a tab that asks for the desktop site": {
    userAgent: LINUX,
    userAgentData: { mobile: false, platform: "Linux" },
    maxTouchPoints: 5,
    platform: "Linux armv81",
  },
  "an iPad, which says it is a Mac": {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
    maxTouchPoints: 5,
    platform: "MacIntel",
  },
}
const COMPUTERS = {
  "a Mac": {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    userAgentData: { mobile: false, platform: "macOS" },
    maxTouchPoints: 0,
    platform: "MacIntel",
  },
  "a laptop with a touch screen": {
    userAgent: LINUX,
    maxTouchPoints: 10,
    platform: "Linux x86_64",
  },
}

function on(navigator: object) {
  vi.stubGlobal("navigator", navigator)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

const config = (clickAction: string) => ({
  uiLanguage: "auto",
  floatingButton: { enabled: true, clickAction, locked: false },
})

describe("v167-to-v168 migration", () => {
  it.each(Object.entries(PHONES))("keeps the frog translating on %s", (_, navigator) => {
    on(navigator)
    const stored = config("panel")

    expect(migrate(stored)).toEqual(config("translate"))
    expect(stored).toEqual(config("panel"))
    expect(migrate(config("translate"))).toEqual(config("translate"))
  })

  it.each(Object.entries(COMPUTERS))("changes nothing on %s", (_, navigator) => {
    on(navigator)

    expect(migrate(config("panel"))).toEqual(config("panel"))
    expect(migrate(config("translate"))).toEqual(config("translate"))
  })

  it("tells a phone as the rest of the extension does", () => {
    for (const [name, navigator] of Object.entries({ ...PHONES, ...COMPUTERS })) {
      on(navigator)
      expect([name, isPhoneOrTablet()]).toEqual([name, isPhoneOrTabletBrowser()])
    }
  })

  it("returns what is not a config as it is", () => {
    on(EDGE_ANDROID)

    expect(migrate(null)).toBeNull()
    expect(migrate({ uiLanguage: "auto" })).toEqual({ uiLanguage: "auto" })
  })
})
