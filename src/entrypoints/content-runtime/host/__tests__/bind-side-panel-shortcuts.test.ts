import type { Config } from "@/types/config/config"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { bindSidePanelShortcutKeys } from "../bind-side-panel-shortcuts"

const { mockGetLocalConfig, mockRegister, mockUnregister, mockSendMessage } = vi.hoisted(() => ({
  mockGetLocalConfig: vi.fn<() => Promise<Config | null>>(),
  mockRegister: vi.fn<(...args: any[]) => any>(),
  mockUnregister: vi.fn<() => void>(),
  mockSendMessage: vi.fn<(...args: any[]) => Promise<unknown>>(),
}))

vi.mock("@tanstack/hotkeys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/hotkeys")>()),
  HotkeyManager: { getInstance: () => ({ register: mockRegister }) },
}))

vi.mock("@/utils/config/storage", () => ({ getLocalConfig: mockGetLocalConfig }))

vi.mock("@/utils/message", () => ({ sendMessage: mockSendMessage }))

const PAGE_OPTIONS = { ignoreInputs: true, preventDefault: true, stopPropagation: true }

function sidePanelConfig(sidePanel: Partial<Config["sidePanel"]> = {}) {
  const config = structuredClone(DEFAULT_CONFIG)
  config.sidePanel = { ...config.sidePanel, enabled: true, ...sidePanel }
  return config
}

function registered(shortcut: string) {
  const call = mockRegister.mock.calls.find(([key]) => key === shortcut)
  return call?.[1] as (() => void) | undefined
}

beforeEach(() => {
  vi.clearAllMocks()
  mockRegister.mockReturnValue({ unregister: mockUnregister })
  mockSendMessage.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("the side panel's keys on a page", () => {
  it("listens for both keys, the default where the settings have none", async () => {
    const config = sidePanelConfig({ translateShortcut: "Alt+Shift+K" })
    delete config.sidePanel.shortcut
    mockGetLocalConfig.mockResolvedValue(config)

    const cleanup = await bindSidePanelShortcutKeys()

    expect(mockRegister).toHaveBeenCalledWith("Alt+Shift+S", expect.any(Function), PAGE_OPTIONS)
    expect(mockRegister).toHaveBeenCalledWith("Alt+Shift+K", expect.any(Function), PAGE_OPTIONS)
    cleanup()
    expect(mockUnregister).toHaveBeenCalledTimes(2)
  })

  it("asks the background while the key is being handled, which Chrome opens its panel in", async () => {
    mockGetLocalConfig.mockResolvedValue(sidePanelConfig())
    await bindSidePanelShortcutKeys()

    registered("Alt+Shift+S")?.()
    expect(mockSendMessage).toHaveBeenLastCalledWith("toggleSidePanel", undefined)
    registered("Alt+Shift+L")?.()
    expect(mockSendMessage).toHaveBeenLastCalledWith("openSidePanelTool", { tool: "translate" })
  })

  it("doesn't mind a background that can't be reached", async () => {
    mockGetLocalConfig.mockResolvedValue(sidePanelConfig())
    mockSendMessage.mockRejectedValue(new Error("Extension context invalidated."))
    await bindSidePanelShortcutKeys()

    registered("Alt+Shift+S")?.()
    await Promise.resolve()
    expect(mockSendMessage).toHaveBeenCalledOnce()
  })

  it("leaves out a key the user cleared, and one that isn't a valid shortcut", async () => {
    mockGetLocalConfig.mockResolvedValue(
      sidePanelConfig({ shortcut: "", translateShortcut: "Alt+" }),
    )

    await bindSidePanelShortcutKeys()

    expect(mockRegister).not.toHaveBeenCalled()
  })

  it("listens for nothing while simple mode has the panel off, or on a phone", async () => {
    mockGetLocalConfig.mockResolvedValue(sidePanelConfig({ enabled: false }))
    await bindSidePanelShortcutKeys()

    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
    })
    mockGetLocalConfig.mockResolvedValue(sidePanelConfig())
    await bindSidePanelShortcutKeys()

    expect(mockRegister).not.toHaveBeenCalled()
  })
})
