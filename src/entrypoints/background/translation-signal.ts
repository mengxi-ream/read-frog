import type { LanguageTag } from "@read-frog/definitions"
import type { FeatureUsageContext } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import { resolveLanguage } from "@read-frog/definitions"
import { browser, storage } from "#imports"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { createFeatureUsageContext } from "@/utils/analytics"
import { normalizeDetectedCode } from "@/utils/config/languages"
import { CONFIG_STORAGE_KEY, DEFAULT_DETECTED_CODE } from "@/utils/constants/config"
import { getDetectedCodeStateKey, getTranslationStateKey } from "@/utils/constants/storage-keys"
import { shouldEnableAutoTranslation } from "@/utils/host/translate/auto-translation"
import { createLogger } from "@/utils/logging/logger"
import { onMessage, sendMessage } from "@/utils/message"
import { recordPageLanguage } from "@/utils/read-aloud/storage"
import { getPageTranslationOriginScope } from "@/utils/url"
import {
  injectHostContentIntoCurrentTabIframesAfterNodeTranslation,
  injectHostContentIntoTabIframes,
} from "./iframe-injection"
import {
  getPageTranslationEnabled,
  getPageTranslationState,
  isAutoTranslationSuppressed,
  isPageTranslationStateInUrlScope,
  setPageTranslationEnabled,
} from "./page-translation-state"
import { queryTabsWithoutAccessPrompt } from "./tabs-without-access-prompt"

const log = createLogger("background/translation-signal")

// Tabs Read Frog does not run in (browser pages, the store) have no receiver,
// so this failing is routine and kept out of the local log.
function notifyPageTranslationStateChanged(tabId: number, enabled: boolean) {
  void sendMessage("notifyTranslationStateChanged", { enabled }, tabId).catch((error) =>
    log.debug("Failed to notify page translation state change", { error }),
  )
}

function requestManagerToTogglePageTranslation(
  tabId: number,
  enabled: boolean,
  analyticsContext?: FeatureUsageContext<"page_translation">,
) {
  void sendMessage("askManagerToTogglePageTranslation", { enabled, analyticsContext }, tabId).catch(
    (error) => log.warn("Failed to ask page translation manager to toggle", { error }),
  )
}

function isIframe(frameId: number | undefined): boolean {
  return frameId !== undefined && frameId !== 0
}

async function getDetectedCodeForTab(tabId: number): Promise<LanguageTag> {
  const storedCode = await storage.getItem<unknown>(getDetectedCodeStateKey(tabId))
  return normalizeDetectedCode(storedCode)
}

function notifyDetectedCodeChanged(detectedCode: LanguageTag) {
  void sendMessage("detectedPageLanguageChanged", { detectedCode })
    // The popup is often closed, so having no receiver is expected.
    .catch(() => {})
}

// The page each tab last recorded the language of. Switching back to a tab
// detects its page again, and that is not another page opened.
const recordedPageUrls = new Map<number, string>()

// Read aloud suggests the languages of the pages read lately.
function rememberPageLanguage(tabId: number, url: string, detectedCodeOrUnd: string) {
  const language = resolveLanguage(detectedCodeOrUnd)
  if (!language || recordedPageUrls.get(tabId) === url) return
  recordedPageUrls.set(tabId, url)
  void recordPageLanguage(language).catch((error) =>
    log.debug("Failed to record the page language", { error }),
  )
}

async function isActiveCurrentWindowTab(tabId: number): Promise<boolean> {
  const [activeTab] = await queryTabsWithoutAccessPrompt({ active: true, currentWindow: true })
  return activeTab?.id === tabId
}

async function publishCachedDetectedCodeForTab(tabId: number): Promise<void> {
  notifyDetectedCodeChanged(await getDetectedCodeForTab(tabId))
}

// Sent to every tab that becomes active, including those with no receiver.
function requestDetectedPageLanguageRefresh(tabId: number) {
  void sendMessage("refreshDetectedPageLanguage", undefined, tabId).catch((error) =>
    log.debug("Failed to refresh detected page language", { error }),
  )
}

async function publishAndRefreshActiveTab(tabId: number): Promise<void> {
  await publishCachedDetectedCodeForTab(tabId)
  requestDetectedPageLanguageRefresh(tabId)
}

export function translationMessage() {
  onMessage("getEnablePageTranslationByTabId", async (msg) => {
    const { tabId } = msg.data
    return await getTranslationState(tabId)
  })

  onMessage("getEnablePageTranslationFromContentScript", async (msg) => {
    const tabId = msg.sender?.tab?.id
    if (typeof tabId === "number") {
      return await getTranslationState(tabId)
    }
    log.error("Invalid tabId in getEnablePageTranslationFromContentScript", {
      data: msg.data,
      sender: msg.sender,
    })
    return false
  })

  onMessage("ensureIframeHostContentInjected", async (msg) => {
    const tabId = msg.data?.tabId ?? msg.sender?.tab?.id
    if (typeof tabId === "number") {
      await injectHostContentIntoTabIframes(tabId)
      return
    }

    log.error("Invalid tabId in ensureIframeHostContentInjected", {
      data: msg.data,
      sender: msg.sender,
    })
  })

  onMessage("injectCurrentIframesAfterTopFrameNodeTranslation", async (msg) => {
    const tabId = msg.sender?.tab?.id
    const frameId = msg.sender?.frameId

    if (typeof tabId === "number" && frameId === 0) {
      await injectHostContentIntoCurrentTabIframesAfterNodeTranslation(tabId)
      return
    }

    log.error("Invalid sender in injectCurrentIframesAfterTopFrameNodeTranslation", {
      data: msg.data,
      sender: msg.sender,
    })
  })

  onMessage("reportDetectedPageLanguage", async (msg) => {
    const tabId = msg.sender?.tab?.id
    const { url, detectedCodeOrUnd } = msg.data
    if (typeof tabId === "number") {
      const detectedCode = normalizeDetectedCode(detectedCodeOrUnd)
      await storage.setItem<LanguageTag>(getDetectedCodeStateKey(tabId), detectedCode)
      rememberPageLanguage(tabId, url, detectedCodeOrUnd)

      if (await isActiveCurrentWindowTab(tabId)) {
        notifyDetectedCodeChanged(detectedCode)
      }

      const config = await storage.getItem<Config>(`local:${CONFIG_STORAGE_KEY}`)
      if (!config) return

      const shouldEnable = await shouldEnableAutoTranslation(url, detectedCodeOrUnd, config)
      if (shouldEnable) {
        // Honor an explicit user refusal for this origin (#2011): language is
        // re-detected on every tab activation, so without this check a manual
        // "show original" would be force-overridden on the next tab switch.
        const state = await getPageTranslationState(tabId)
        if (isAutoTranslationSuppressed(state, url)) return

        requestManagerToTogglePageTranslation(
          tabId,
          true,
          createFeatureUsageContext(
            ANALYTICS_FEATURE.PAGE_TRANSLATION,
            ANALYTICS_SURFACE.PAGE_AUTO,
          ),
        )
      }
      return
    }

    log.error("Invalid tabId in reportDetectedPageLanguage", { data: msg.data, sender: msg.sender })
  })

  onMessage("getDetectedCode", async (msg) => {
    const tabId = msg.sender?.tab?.id
    if (typeof tabId === "number") {
      return await getDetectedCodeForTab(tabId)
    }

    const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true })
    if (typeof activeTab?.id === "number") {
      return await getDetectedCodeForTab(activeTab.id)
    }

    return DEFAULT_DETECTED_CODE
  })

  onMessage("tryToSetEnablePageTranslationByTabId", async (msg) => {
    const { tabId, enabled, analyticsContext } = msg.data
    if (!enabled) {
      // Record the user's refusal before asking the manager to stop, so a
      // concurrent tab-activation re-detection cannot re-enable in between.
      const tabUrl = await browser.tabs
        .get(tabId)
        .then((tab) => tab.url)
        .catch(() => undefined)
      await setPageTranslationEnabled(tabId, false, tabUrl, true)
      notifyPageTranslationStateChanged(tabId, false)
    }
    requestManagerToTogglePageTranslation(tabId, enabled, analyticsContext)
  })

  onMessage("tryToSetEnablePageTranslationOnContentScript", async (msg) => {
    const tabId = msg.sender?.tab?.id
    const { enabled, analyticsContext } = msg.data
    if (typeof tabId === "number") {
      log.debug("sending tryToSetEnablePageTranslationOnContentScript to manager", {
        enabled,
        tabId,
      })
      if (!enabled) {
        await setPageTranslationEnabled(tabId, false, msg.sender?.tab?.url, true)
        notifyPageTranslationStateChanged(tabId, false)
      }
      requestManagerToTogglePageTranslation(tabId, enabled, analyticsContext)
    } else {
      log.error("tabId is not a number", { data: msg.data, sender: msg.sender })
    }
  })

  onMessage("setAndNotifyPageTranslationStateChangedByManager", async (msg) => {
    const tabId = msg.sender?.tab?.id
    const { enabled, url, userInitiated } = msg.data
    if (typeof tabId === "number") {
      const senderFrameId = msg.sender?.frameId

      if (isIframe(senderFrameId)) {
        // Iframe echoes only synchronize UI; they must not write tab-level
        // state (including the userDisabled marker) because that state is
        // scoped to the top-frame origin and iframe echoes carry iframe URLs.
        // Only re-broadcast when the echo agrees with the stored state, so an
        // iframe-only stop cannot make the UI contradict a still-translating
        // top frame.
        const currentEnabled = await getPageTranslationEnabled(tabId)
        if (enabled !== currentEnabled) return

        notifyPageTranslationStateChanged(tabId, currentEnabled)
        return
      }

      await setPageTranslationEnabled(tabId, enabled, url ?? msg.sender?.tab?.url, userInitiated)
      notifyPageTranslationStateChanged(tabId, enabled)

      if (enabled) {
        void injectHostContentIntoTabIframes(tabId)
      }
    } else {
      log.error("tabId is not a number", { data: msg.data, sender: msg.sender })
    }
  })

  // === Helper Functions ===
  async function getTranslationState(tabId: number): Promise<boolean> {
    return await getPageTranslationEnabled(tabId)
  }

  // === Cleanup ===
  browser.tabs.onRemoved.addListener(async (tabId) => {
    recordedPageUrls.delete(tabId)
    await storage.removeItem(getTranslationStateKey(tabId))
    await storage.removeItem(getDetectedCodeStateKey(tabId))
  })

  browser.tabs.onActivated.addListener(async (activeInfo) => {
    await publishAndRefreshActiveTab(activeInfo.tabId)
  })

  // Clear translation state only when the tab leaves the origin where it was
  // enabled (or where the user manually disabled it).
  browser.webNavigation.onCommitted.addListener(async (details) => {
    // Only handle main frame navigations, not iframes
    if (details.frameId !== 0) return

    const state = await getPageTranslationState(details.tabId)
    if (!state) return

    if (state.enabled) {
      if (isPageTranslationStateInUrlScope(state, details.url)) return

      await storage.removeItem(getTranslationStateKey(details.tabId))
      return
    }

    // A user's manual-off marker only applies to the origin it was set on;
    // clear it once the tab commits to a different origin (or an origin-less
    // URL like chrome://) so other sites keep auto-translating.
    if (state.userDisabled) {
      if (state.origin && state.origin === getPageTranslationOriginScope(details.url)) return

      await storage.removeItem(getTranslationStateKey(details.tabId))
    }
  })
}
