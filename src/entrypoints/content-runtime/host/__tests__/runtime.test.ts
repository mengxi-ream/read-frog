// @vitest-environment jsdom

import type { LanguageTag } from "@read-frog/definitions"
import type { PageLanguages } from "@/utils/content/page-language"
import { act } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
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
  mockReadPageLanguages,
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
  mockReadPageLanguages: vi.fn<(...args: any[]) => any>(),
  mockEnsurePresetStyles: vi.fn<(...args: any[]) => any>(),
  mockOnMessage: vi.fn<(...args: any[]) => any>(),
  mockRegisterNodeTranslationTriggers: vi.fn<(...args: any[]) => any>(),
  mockSendMessage: vi.fn<(...args: any[]) => any>(),
  mockSetupUrlChangeListener: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/content/page-language", () => ({
  readPageLanguages: mockReadPageLanguages,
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

type PageProfile = Pick<PageLanguages, "profile">

const inLanguage = (language?: LanguageTag): PageProfile => ({
  profile: {
    shares: new Map(language ? [[language, 1]] : []),
    regionalEntry: null,
    hasEnoughText: true,
  },
})

function goTo(path: string) {
  const from = window.location.href
  window.history.pushState({}, "", path)
  const to = window.location.href
  window.dispatchEvent(new CustomEvent("extension:URLChange", { detail: { from, to } }))
  return { from, to }
}

const getLanguageReports = () =>
  mockSendMessage.mock.calls
    .filter(([name]) => name === "reportDetectedPageLanguage")
    .map(([, data]) => data)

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
    mockReadPageLanguages.mockReset().mockResolvedValue(inLanguage("fr"))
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

    const { to } = goTo("/articles/2?ref=nav#comments")
    await flushAsyncWork()

    expect(manager!.start).toHaveBeenCalledTimes(1)
    expect(manager!.refreshSiteRuleCSS).toHaveBeenCalledTimes(1)
    expect(manager!.stop).not.toHaveBeenCalled()
    expect(getLanguageReports()).toContainEqual({ url: to, languages: ["fr"] })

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

    const { to } = goTo("/articles/3")
    await flushAsyncWork()

    expect(manager!.start).not.toHaveBeenCalled()
    expect(manager!.refreshSiteRuleCSS).not.toHaveBeenCalled()
    expect(manager!.stop).not.toHaveBeenCalled()
    expect(getLanguageReports()).toContainEqual({ url: to, languages: ["fr"] })

    invalidate()
  })

  it("refreshes and reports detected language when background requests active-tab refresh", async () => {
    const { ctx, invalidate } = createContentScriptContext()
    await bootstrapHostContent(ctx, null)
    await flushAsyncWork()

    mockSendMessage.mockClear()
    mockReadPageLanguages.mockClear()
    mockReadPageLanguages.mockResolvedValueOnce(inLanguage("ja"))

    const refreshHandler = messageHandlers.get("refreshDetectedPageLanguage")
    if (!refreshHandler) {
      throw new Error("Expected refreshDetectedPageLanguage handler to be registered")
    }

    refreshHandler()
    await flushAsyncWork()

    expect(mockReadPageLanguages).toHaveBeenCalledOnce()
    expect(getLanguageReports()).toEqual([{ url: window.location.href, languages: ["ja"] }])
    expect(managerInstances[0]?.getDetectedPageLanguage?.(window.location.href)).toBe("ja")

    invalidate()
  })

  it("waits for the page to be idle only while translation can't start by itself", async () => {
    const watch = vi.spyOn(storage, "watch").mockReturnValue(vi.fn<() => void>())
    const { ctx, invalidate } = createContentScriptContext()
    try {
      await bootstrapHostContent(ctx, DEFAULT_CONFIG)
      expect(mockReadPageLanguages).toHaveBeenLastCalledWith({ isAwaited: false })

      const config = structuredClone(DEFAULT_CONFIG)
      config.pageTranslation.page.autoTranslateLanguages = ["ja"]
      watch.mock.calls.find(([key]) => key === `local:${CONFIG_STORAGE_KEY}`)![1](
        config,
        DEFAULT_CONFIG,
      )
      goTo("/articles/4")
      await flushAsyncWork()
      expect(mockReadPageLanguages).toHaveBeenLastCalledWith({ isAwaited: true })
      invalidate()
    } finally {
      watch.mockRestore()
    }
  })

  it("ignores an older detection that completes after the page URL changes", async () => {
    const { ctx, invalidate } = createContentScriptContext()
    await bootstrapHostContent(ctx, null)
    const manager = managerInstances[0]
    mockSendMessage.mockClear()
    let resolveOld: ((languages: PageProfile) => void) | undefined
    mockReadPageLanguages.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve
        }),
    )
    mockReadPageLanguages.mockResolvedValueOnce(inLanguage("ja"))

    messageHandlers.get("refreshDetectedPageLanguage")?.()
    const { from, to } = goTo("/analytics-new-page")
    await flushAsyncWork()
    resolveOld?.(inLanguage("fr"))
    await flushAsyncWork()

    expect(manager?.getDetectedPageLanguage?.(from)).toBeUndefined()
    expect(manager?.getDetectedPageLanguage?.(to)).toBe("ja")
    expect(getLanguageReports()).toEqual([{ url: to, languages: ["ja"] }])
    invalidate()
  })

  describe("a while after a page appeared", () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it("reads it again, and reports a language that only shows by then", async () => {
      const { ctx, invalidate } = createContentScriptContext()
      mockReadPageLanguages.mockResolvedValueOnce(inLanguage())
      await bootstrapHostContent(ctx, null)
      const url = window.location.href
      expect(getLanguageReports()).toEqual([{ url, languages: [] }])

      await vi.advanceTimersByTimeAsync(2000)
      expect(getLanguageReports()).toEqual([
        { url, languages: [] },
        { url, languages: ["fr"] },
      ])
      invalidate()
    })

    it("says nothing when it still reads the same", async () => {
      const { ctx, invalidate } = createContentScriptContext()
      await bootstrapHostContent(ctx, null)
      await vi.advanceTimersByTimeAsync(2000)
      expect(mockReadPageLanguages).toHaveBeenCalledTimes(2)
      expect(getLanguageReports()).toHaveLength(1)
      invalidate()
    })

    it("waits for a first look that is not done yet", async () => {
      const { ctx, invalidate } = createContentScriptContext()
      let endFirstLook: ((languages: PageProfile) => void) | undefined
      mockReadPageLanguages.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            endFirstLook = resolve
          }),
      )
      const url = window.location.href
      const started = bootstrapHostContent(ctx, null)
      await vi.advanceTimersByTimeAsync(5000)
      expect(mockReadPageLanguages).toHaveBeenCalledOnce()

      endFirstLook?.(inLanguage("ja"))
      await started
      await vi.advanceTimersByTimeAsync(0)
      expect(getLanguageReports()).toEqual([
        { url, languages: ["ja"] },
        { url, languages: ["fr"] },
      ])
      invalidate()
    })

    it("leaves a page alone that was left, or a runtime that has ended", async () => {
      const { ctx, invalidate } = createContentScriptContext()
      await bootstrapHostContent(ctx, null)
      await vi.advanceTimersByTimeAsync(1000)
      goTo("/left-early")
      await vi.advanceTimersByTimeAsync(1000)
      // The first page once, the new page once.
      expect(mockReadPageLanguages).toHaveBeenCalledTimes(2)

      invalidate()
      await vi.advanceTimersByTimeAsync(2000)
      expect(mockReadPageLanguages).toHaveBeenCalledTimes(2)
    })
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
