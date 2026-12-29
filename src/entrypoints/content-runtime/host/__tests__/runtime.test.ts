// @vitest-environment jsdom

import { act } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { toastManager } from "@/components/ui/base-ui/toast"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { restoreSourceInCopy } from "@/utils/host/translate/dom/translation-cleanup"
import { bootstrapHostContent } from "../runtime"

const {
  messageHandlers,
  managerInstances,
  mockBindTranslationShortcutKey,
  mockClearEffectiveSiteControlUrl,
  mockDetectPageLanguageLightweight,
  mockEnsurePresetStyles,
  mockOnMessage,
  mockRegisterNodeTranslationTriggers,
  mockSendMessage,
  mockSetupUrlChangeListener,
} = vi.hoisted(() => ({
  messageHandlers: new Map<string, (msg?: any) => any>(),
  managerInstances: [] as Array<{
    isActive: boolean
    getDetectedPageLanguage?: (url: string) => string | undefined
    start: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
    refreshSiteRuleCSS: ReturnType<typeof vi.fn>
    setTitleTranslationEnabled: ReturnType<typeof vi.fn>
    registerPageTranslationTriggers: ReturnType<typeof vi.fn>
  }>,
  mockBindTranslationShortcutKey: vi.fn<(...args: any[]) => any>(),
  mockClearEffectiveSiteControlUrl: vi.fn<(...args: any[]) => any>(),
  mockDetectPageLanguageLightweight: vi.fn<(...args: any[]) => any>(),
  mockEnsurePresetStyles: vi.fn<(...args: any[]) => any>(),
  mockOnMessage: vi.fn<(...args: any[]) => any>(),
  mockRegisterNodeTranslationTriggers: vi.fn<(...args: any[]) => any>(),
  mockSendMessage: vi.fn<(...args: any[]) => any>(),
  mockSetupUrlChangeListener: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/content/page-language", () => ({
  detectPageLanguageLightweight: mockDetectPageLanguageLightweight,
}))

vi.mock("@/utils/host/translate/ui/style-injector", () => ({
  ensurePresetStyles: mockEnsurePresetStyles,
}))

vi.mock("@/utils/message", () => ({
  onMessage: mockOnMessage,
  sendMessage: mockSendMessage,
}))

vi.mock("@/utils/site-control", () => ({
  clearEffectiveSiteControlUrl: mockClearEffectiveSiteControlUrl,
}))

vi.mock("../listen", () => ({
  setupUrlChangeListener: mockSetupUrlChangeListener,
}))

// Watches storage of its own; its tests are in bind-side-panel-selection.test.ts.
vi.mock("../bind-side-panel-selection", () => ({
  bindSidePanelSelectionForwarding: async () => () => {},
}))

vi.mock("../translation-control/bind-translation-shortcut", () => ({
  bindTranslationShortcutKey: mockBindTranslationShortcutKey,
}))

vi.mock("../translation-control/node-translation", () => ({
  registerNodeTranslationTriggers: mockRegisterNodeTranslationTriggers,
}))

vi.mock("../translation-control/page-translation", () => ({
  PageTranslationManager: class {
    isActive = false
    getDetectedPageLanguage?: (url: string) => string | undefined
    start = vi.fn<(...args: any[]) => any>(async () => {
      this.isActive = true
    })

    stop = vi.fn<(...args: any[]) => any>(() => {
      this.isActive = false
    })

    refreshSiteRuleCSS = vi.fn<(...args: any[]) => any>(async () => {})

    setTitleTranslationEnabled = vi.fn<(...args: any[]) => any>()

    registerPageTranslationTriggers = vi.fn<(...args: any[]) => any>(() =>
      vi.fn<(...args: any[]) => any>(),
    )

    constructor(_options: unknown, getDetectedPageLanguage?: (url: string) => string | undefined) {
      this.getDetectedPageLanguage = getDetectedPageLanguage
      managerInstances.push(this)
    }
  },
}))

function createContentScriptContext() {
  const invalidationCallbacks: Array<() => void> = []

  return {
    ctx: {
      onInvalidated: (callback: () => void) => {
        invalidationCallbacks.push(callback)
        return () => {
          invalidationCallbacks.splice(invalidationCallbacks.indexOf(callback), 1)
        }
      },
    },
    invalidate: () => {
      for (const callback of invalidationCallbacks) {
        callback()
      }
    },
  }
}

async function flushAsyncWork(): Promise<void> {
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await Promise.resolve()
}

describe("bootstrapHostContent URL changes", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    messageHandlers.clear()
    managerInstances.length = 0

    mockSetupUrlChangeListener.mockReturnValue(vi.fn<(...args: any[]) => any>())
    mockRegisterNodeTranslationTriggers.mockReturnValue(vi.fn<(...args: any[]) => any>())
    mockBindTranslationShortcutKey.mockResolvedValue(vi.fn<(...args: any[]) => any>())
    mockOnMessage.mockImplementation((name: string, handler: (msg?: any) => any) => {
      messageHandlers.set(name, handler)
      return vi.fn<(...args: any[]) => any>()
    })
    mockDetectPageLanguageLightweight.mockResolvedValue({ detectedCodeOrUnd: "fra" })
    mockSendMessage.mockImplementation((name: string) => {
      if (name === "getEnablePageTranslationFromContentScript") return Promise.resolve(false)

      return Promise.resolve(undefined)
    })
  })

  it("only refreshes site CSS on same-origin SPA navigation, keeping the session active", async () => {
    mockSendMessage.mockImplementation((name: string) => {
      if (name === "getEnablePageTranslationFromContentScript") return Promise.resolve(true)

      return Promise.resolve(undefined)
    })

    const { ctx, invalidate } = createContentScriptContext()
    await bootstrapHostContent(ctx, null)
    const manager = managerInstances[0]

    window.dispatchEvent(
      new CustomEvent("extension:URLChange", {
        detail: {
          from: "https://example.com/articles/1",
          to: "https://example.com/articles/2?ref=nav#comments",
        },
      }),
    )
    await flushAsyncWork()

    expect(manager!.start).toHaveBeenCalledTimes(1)
    expect(manager!.refreshSiteRuleCSS).toHaveBeenCalledTimes(1)
    expect(manager!.stop).not.toHaveBeenCalled()
    expect(mockSendMessage).toHaveBeenCalledWith("reportDetectedPageLanguage", {
      url: "https://example.com/articles/2?ref=nav#comments",
      detectedCodeOrUnd: "fra",
    })

    invalidate()
  })

  it("applies the tab title switch to the live session and stops watching on invalidation", async () => {
    const unwatch = vi.fn<() => void>()
    const watch = vi.spyOn(storage, "watch").mockReturnValue(unwatch)
    const { ctx, invalidate } = createContentScriptContext()
    try {
      await bootstrapHostContent(ctx, null)
      const manager = managerInstances[0]!
      const onConfigChange = watch.mock.calls.find(
        ([key]) => key === `local:${CONFIG_STORAGE_KEY}`,
      )?.[1]
      expect(onConfigChange).toBeDefined()

      const switchedOff = structuredClone(DEFAULT_CONFIG)
      switchedOff.pageTranslation.page.translateTitle = false
      onConfigChange!(switchedOff, DEFAULT_CONFIG)

      expect(manager.setTitleTranslationEnabled).toHaveBeenLastCalledWith(false)
      expect(manager.stop).not.toHaveBeenCalled()

      // Written before v109: the schema default keeps the title translated.
      const preMigration: any = structuredClone(DEFAULT_CONFIG)
      delete preMigration.pageTranslation.page.translateTitle
      onConfigChange!(preMigration, switchedOff)

      expect(manager.setTitleTranslationEnabled).toHaveBeenLastCalledWith(true)

      invalidate()
      expect(unwatch).toHaveBeenCalledOnce()
    } finally {
      watch.mockRestore()
    }
  })

  it("takes the translations off the page when simple mode switches page translation off", async () => {
    const watch = vi.spyOn(storage, "watch").mockReturnValue(vi.fn<() => void>())
    const { ctx, invalidate } = createContentScriptContext()
    try {
      await bootstrapHostContent(ctx, null)
      const manager = managerInstances[0]!
      const onConfigChange = watch.mock.calls.find(
        ([key]) => key === `local:${CONFIG_STORAGE_KEY}`,
      )?.[1]

      const switchedOff = structuredClone(DEFAULT_CONFIG)
      switchedOff.pageTranslation.enabled = false
      manager.isActive = true
      onConfigChange!(DEFAULT_CONFIG, switchedOff)
      expect(manager.stop).not.toHaveBeenCalled()

      onConfigChange!(switchedOff, DEFAULT_CONFIG)
      // Not a refusal of this site: auto-translation comes back with the switch.
      expect(manager.stop).toHaveBeenCalledExactlyOnceWith()
      expect(manager.isActive).toBe(false)

      invalidate()
    } finally {
      watch.mockRestore()
    }
  })

  it("cancels a start still awaiting its checks when simple mode switches page translation off", async () => {
    const watch = vi.spyOn(storage, "watch").mockReturnValue(vi.fn<() => void>())
    const { ctx, invalidate } = createContentScriptContext()
    try {
      await bootstrapHostContent(ctx, null)
      const manager = managerInstances[0]!
      const onConfigChange = watch.mock.calls.find(
        ([key]) => key === `local:${CONFIG_STORAGE_KEY}`,
      )?.[1]

      // Not active yet: the manager activates only once the start's checks pass, and its
      // stop() cancels a start still waiting on them.
      const switchedOff = structuredClone(DEFAULT_CONFIG)
      switchedOff.pageTranslation.enabled = false
      onConfigChange!(switchedOff, DEFAULT_CONFIG)

      expect(manager.stop).toHaveBeenCalledExactlyOnceWith()

      invalidate()
    } finally {
      watch.mockRestore()
    }
  })

  it("keeps inactive page translation inactive and only asks auto-translation on SPA navigation", async () => {
    const { ctx, invalidate } = createContentScriptContext()
    await bootstrapHostContent(ctx, null)
    const manager = managerInstances[0]

    window.dispatchEvent(
      new CustomEvent("extension:URLChange", {
        detail: {
          from: "https://example.com/articles/1",
          to: "https://example.com/articles/2",
        },
      }),
    )
    await flushAsyncWork()

    expect(manager!.start).not.toHaveBeenCalled()
    expect(manager!.refreshSiteRuleCSS).not.toHaveBeenCalled()
    expect(manager!.stop).not.toHaveBeenCalled()
    expect(mockSendMessage).toHaveBeenCalledWith("reportDetectedPageLanguage", {
      url: "https://example.com/articles/2",
      detectedCodeOrUnd: "fra",
    })

    invalidate()
  })

  it("refreshes and reports detected language when background requests active-tab refresh", async () => {
    const { ctx, invalidate } = createContentScriptContext()
    await bootstrapHostContent(ctx, null)
    await flushAsyncWork()

    mockSendMessage.mockClear()
    mockDetectPageLanguageLightweight.mockClear()
    mockDetectPageLanguageLightweight.mockResolvedValueOnce({ detectedCodeOrUnd: "jpn" })

    const refreshHandler = messageHandlers.get("refreshDetectedPageLanguage")
    if (!refreshHandler) {
      throw new Error("Expected refreshDetectedPageLanguage handler to be registered")
    }

    refreshHandler()
    await flushAsyncWork()

    expect(mockDetectPageLanguageLightweight).toHaveBeenCalledOnce()
    expect(mockSendMessage).toHaveBeenCalledWith("reportDetectedPageLanguage", {
      url: window.location.href,
      detectedCodeOrUnd: "jpn",
    })
    expect(managerInstances[0]?.getDetectedPageLanguage?.(window.location.href)).toBe("jpn")

    invalidate()
  })

  it("ignores an older detection that completes after the page URL changes", async () => {
    const { ctx, invalidate } = createContentScriptContext()
    await bootstrapHostContent(ctx, null)
    const manager = managerInstances[0]
    const oldUrl = window.location.href
    let resolveOld: ((result: { detectedCodeOrUnd: string }) => void) | undefined
    mockDetectPageLanguageLightweight.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve
        }),
    )
    mockDetectPageLanguageLightweight.mockResolvedValueOnce({ detectedCodeOrUnd: "jpn" })

    messageHandlers.get("refreshDetectedPageLanguage")?.()
    window.history.pushState({}, "", "/analytics-new-page")
    const newUrl = window.location.href
    window.dispatchEvent(
      new CustomEvent("extension:URLChange", { detail: { from: oldUrl, to: newUrl } }),
    )
    await flushAsyncWork()
    resolveOld?.({ detectedCodeOrUnd: "fra" })
    await flushAsyncWork()

    expect(manager?.getDetectedPageLanguage?.(oldUrl)).toBeUndefined()
    expect(manager?.getDetectedPageLanguage?.(newUrl)).toBe("jpn")
    invalidate()
  })

  // The content runtime's parts share one toastManager, and the selection UI
  // already renders every toast it gets; a surface here would show each twice.
  it("mounts no toast surface of its own", async () => {
    const { ctx, invalidate } = createContentScriptContext()
    await bootstrapHostContent(ctx, null)
    await act(flushAsyncWork)

    act(() => {
      toastManager.add({ title: "Source and target language are the same" })
    })
    await act(flushAsyncWork)

    const toastHosts = [...document.body.querySelectorAll("*")].filter((element) =>
      element.shadowRoot?.querySelector('[data-slot="toast"]'),
    )
    expect(toastHosts).toEqual([])

    act(() => toastManager.close())
    invalidate()
  })

  it("leaves the restore of the page's own text for scripts that read the page, past invalidation too", async () => {
    delete window.__READ_FROG_RESTORE_SOURCE_IN_COPY__
    const { ctx, invalidate } = createContentScriptContext()

    await bootstrapHostContent(ctx, null)
    expect(window.__READ_FROG_RESTORE_SOURCE_IN_COPY__).toBe(restoreSourceInCopy)

    invalidate()
    expect(window.__READ_FROG_RESTORE_SOURCE_IN_COPY__).toBe(restoreSourceInCopy)
  })
})
