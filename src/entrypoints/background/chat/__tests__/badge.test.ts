import type { Config } from "@/types/config/config"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { refreshChatBadge } from "../badge"

const state = vi.hoisted(() => ({ config: null as unknown, waiting: 0 }))

vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: vi.fn<() => Promise<unknown>>(async () => state.config),
}))

vi.mock("@/utils/chat/store", () => ({
  countWaitingConversations: vi.fn<() => Promise<number>>(async () => state.waiting),
}))

const withSidePanel = (sidePanel: boolean): Config => ({
  ...DEFAULT_CONFIG,
  betaExperience: { ...DEFAULT_CONFIG.betaExperience, sidePanel },
})

describe("refreshChatBadge", () => {
  const setBadgeText = vi.fn<(details: { text: string }) => Promise<void>>(async () => {})

  beforeEach(() => {
    setBadgeText.mockClear()
    Object.assign(browser.action, {
      setBadgeText,
      setBadgeBackgroundColor: vi.fn<() => Promise<void>>(async () => {}),
    })
    state.waiting = 2
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("counts the conversations that wait while the side panel is on", async () => {
    vi.stubEnv("BROWSER", "chrome")
    state.config = withSidePanel(true)
    await refreshChatBadge()
    expect(setBadgeText).toHaveBeenLastCalledWith({ text: "2" })
  })

  // Nothing else reaches Chat there, and so nothing would clear the count.
  it.each(["chrome", "edge"])(
    "shows no count in %s while the side panel beta is off",
    async (target) => {
      vi.stubEnv("BROWSER", target)
      state.config = withSidePanel(false)
      await refreshChatBadge()
      expect(setBadgeText).toHaveBeenLastCalledWith({ text: "" })
    },
  )

  it("counts them in Firefox, whose sidebar stays with the beta off", async () => {
    vi.stubEnv("BROWSER", "firefox")
    state.config = withSidePanel(false)
    await refreshChatBadge()
    expect(setBadgeText).toHaveBeenLastCalledWith({ text: "2" })
  })
})
