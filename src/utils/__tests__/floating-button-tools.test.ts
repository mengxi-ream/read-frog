import type { Config } from "@/types/config/config"
import { describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  getFloatingButtonTools,
  getFrogClickAction,
  reorderFloatingButtonTools,
  setFloatingButtonToolPinned,
} from "@/utils/floating-button-tools"

vi.stubEnv("BROWSER", "chrome")

function configWith({
  toolkit = true,
  sidePanel = true,
  clickAction = "translate",
  order = ["sidePanel", "difficultWords", "translate"],
  unpinned = [],
}: {
  toolkit?: boolean
  sidePanel?: boolean
  clickAction?: "panel" | "translate"
  order?: string[]
  unpinned?: string[]
} = {}): Config {
  return {
    ...DEFAULT_CONFIG,
    betaExperience: { ...DEFAULT_CONFIG.betaExperience, toolkit },
    sidePanel: { ...DEFAULT_CONFIG.sidePanel, enabled: sidePanel },
    floatingButton: { ...DEFAULT_CONFIG.floatingButton, clickAction, order, unpinned },
    difficultWords: { ...DEFAULT_CONFIG.difficultWords, enabled: true },
  }
}

const ids = (config: Config) => getFloatingButtonTools(config).map((tool) => tool.id)

describe("getFloatingButtonTools", () => {
  it("starts new installs locked, with the side panel first, and a click opening it", () => {
    expect(DEFAULT_CONFIG.floatingButton.locked).toBe(true)
    expect(DEFAULT_CONFIG.floatingButton.order[0]).toBe("sidePanel")
    expect(DEFAULT_CONFIG.floatingButton.clickAction).toBe("panel")
    expect(getFrogClickAction(DEFAULT_CONFIG)).toBe("panel")
  })

  it("starts new Firefox installs opening the panel too, which shows in the page there", async () => {
    vi.resetModules()
    vi.stubEnv("BROWSER", "firefox")
    try {
      const { DEFAULT_CONFIG: firefoxDefaults } = await import("@/utils/constants/config")
      expect(firefoxDefaults.floatingButton.clickAction).toBe("panel")
    } finally {
      vi.stubEnv("BROWSER", "chrome")
    }
  })

  it.each(["firefox", "safari"])(
    "opens the panel on a click in %s, which shows it in the page",
    (target) => {
      vi.stubEnv("BROWSER", target)
      try {
        const config = configWith({ clickAction: "panel" })
        expect(getFrogClickAction(config)).toBe("panel")
        expect(ids(config)).toEqual(["difficultWords", "translate"])
      } finally {
        vi.stubEnv("BROWSER", "chrome")
      }
    },
  )

  it("opens the panel on a click in a browser without its own, such as Chromium 109", () => {
    // As a content script sees it: no `chrome.sidePanel`, only the user agent.
    vi.stubGlobal("chrome", {})
    vi.stubGlobal("navigator", {
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/109.0.0.0 Safari/537.36",
    })
    try {
      expect(getFrogClickAction(configWith({ clickAction: "panel" }))).toBe("panel")
      expect(ids(configWith({ clickAction: "translate" }))).toEqual(["sidePanel", "difficultWords"])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("translates on a click on a phone, which has no side panel", () => {
    vi.stubGlobal("navigator", {
      userAgent:
        "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36",
    })
    try {
      const config = configWith({ clickAction: "panel" })
      expect(getFrogClickAction(config)).toBe("translate")
      expect(ids(config)).toEqual(["difficultWords"])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("leaves out translate where the frog translates", () => {
    expect(ids(configWith({ clickAction: "translate" }))).toEqual(["sidePanel", "difficultWords"])
  })

  it("leaves out the side panel where the frog opens it", () => {
    expect(ids(configWith({ clickAction: "panel" }))).toEqual(["difficultWords", "translate"])
  })

  it("leaves out the side panel while simple mode has it off, where the frog translates", () => {
    expect(ids(configWith({ sidePanel: false, clickAction: "panel" }))).toEqual(["difficultWords"])
  })

  it("keeps the buttons from before the Toolkit while its beta is off, whatever was set", () => {
    const config = configWith({
      toolkit: false,
      order: ["translate", "difficultWords", "sidePanel"],
      unpinned: ["difficultWords"],
    })
    expect(getFloatingButtonTools(config)).toEqual([
      { id: "difficultWords", pinned: true },
      { id: "translate", pinned: true },
    ])
  })

  it("follows the stored order and pins, skipping unknown ids and adding missing ones last", () => {
    const config = configWith({
      clickAction: "panel",
      order: ["translate", "aNewerBuildsTool", "translate", "difficultWords"],
      unpinned: ["translate"],
    })
    expect(getFloatingButtonTools(config)).toEqual([
      { id: "translate", pinned: false },
      { id: "difficultWords", pinned: true },
    ])
    expect(reorderFloatingButtonTools(config.floatingButton, []).order).toEqual([
      "translate",
      "difficultWords",
      "sidePanel",
    ])
  })
})

describe("reorderFloatingButtonTools", () => {
  it("moves the listed tools among their own places and leaves the others", () => {
    const { floatingButton } = configWith()
    // The panel lists only what shows; translate is hidden and keeps its place.
    expect(
      reorderFloatingButtonTools(floatingButton, ["difficultWords", "sidePanel"]).order,
    ).toEqual(["difficultWords", "sidePanel", "translate"])
  })
})

describe("setFloatingButtonToolPinned", () => {
  it("adds and removes a tool from the unpinned list once", () => {
    const { floatingButton } = configWith({ unpinned: ["translate"] })
    const unpinned = setFloatingButtonToolPinned(floatingButton, "sidePanel", false)
    expect(unpinned.unpinned).toEqual(["translate", "sidePanel"])
    expect(setFloatingButtonToolPinned(unpinned, "sidePanel", false).unpinned).toEqual([
      "translate",
      "sidePanel",
    ])
    expect(setFloatingButtonToolPinned(unpinned, "translate", true).unpinned).toEqual(["sidePanel"])
  })
})
