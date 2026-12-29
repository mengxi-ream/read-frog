import type { ContentScriptContext } from "#imports"
import type { Config } from "@/types/config/config"
import { storage } from "#imports"
import { parseConfig } from "@/utils/config/repair"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  getDetectedPageLanguage,
  setDetectedPageLanguage,
} from "@/utils/content/detected-page-language"
import { detectPageLanguageLightweight } from "@/utils/content/page-language"
import { isFeatureOn } from "@/utils/features"
import { restoreSourceInCopy } from "@/utils/host/translate/dom/translation-cleanup"
import { ensurePresetStyles } from "@/utils/host/translate/ui/style-injector"
import { createLogger } from "@/utils/logging/logger"
import { onMessage, sendMessage } from "@/utils/message"
import { clearEffectiveSiteControlUrl } from "@/utils/site-control"
import { areSamePageTranslationOrigin } from "@/utils/url"
import { listenForLiveCaptions } from "../live-captions/listen"
import { setupLiveCaptionsNotices } from "../live-captions/notices"
import { bindSidePanelSelectionForwarding } from "./bind-side-panel-selection"
import { bindSidePanelShortcutKeys } from "./bind-side-panel-shortcuts"
import { bindTranslationHubShortcutKey } from "./bind-translation-hub-shortcut"
import { setupUrlChangeListener } from "./listen"
import { closePageDiagnosisPanel, togglePageDiagnosisPanel } from "./page-diagnosis"
import { bindTranslationModeShortcutKey } from "./translation-control/bind-translation-mode-shortcut"
import { bindTranslationShortcutKey } from "./translation-control/bind-translation-shortcut"
import { registerNodeTranslationTriggers } from "./translation-control/node-translation"
import { PageTranslationManager } from "./translation-control/page-translation"

const log = createLogger("content-runtime/host/runtime")

export async function bootstrapHostContent(
  ctx: Pick<ContentScriptContext, "onInvalidated">,
  initialConfig: Config | null,
) {
  ensurePresetStyles(document)

  // Never taken back: a newer instance of this runtime in the same world puts its own in
  // its place, and taking this one back on invalidation could take that one. After an
  // extension update a script injected to read the page runs in a new world. It finds
  // none there (Chrome), or the one of a runtime the new version started (Firefox runs an
  // extension's content scripts in the tabs that are open when it starts), which has no
  // record of what the old runtime translated: `serializeSourceDocument`
  // (host/translate/webpage-context) reads the page then.
  window.__READ_FROG_RESTORE_SOURCE_IN_COPY__ = restoreSourceInCopy

  // No toast surface of its own: the selection UI renders the content
  // runtime's toasts (see content-runtime/selection/app.tsx).
  const cleanupUrlListener = setupUrlChangeListener()

  const stopLiveCaptions = window === window.top ? listenForLiveCaptions() : () => {}

  const teardownNodeTranslation = registerNodeTranslationTriggers()

  const preloadConfig =
    initialConfig?.pageTranslation.page.preload ?? DEFAULT_CONFIG.pageTranslation.page.preload
  let detectionGeneration = 0
  const manager = new PageTranslationManager(
    {
      root: null,
      rootMargin: `${preloadConfig.margin}px`,
      threshold: preloadConfig.threshold,
    },
    getDetectedPageLanguage,
  )

  const cleanupPageTranslationTriggers = manager.registerPageTranslationTriggers()

  // The tab-title switch applies to an already-translated page at once, and
  // switching page translation off in simple mode takes the translations off
  // the page. Only the top frame owns the title, so iframes skip parsing every
  // config write; they stop when the top frame's stop reaches them.
  const cleanupConfigWatch =
    window === window.top
      ? storage.watch<Config>(`local:${CONFIG_STORAGE_KEY}`, (config) => {
          if (config === null) return
          const parsedConfig = parseConfig(config).config
          manager.setTitleTranslationEnabled(parsedConfig.pageTranslation.page.translateTitle)
          // Not only while active: stop() also cancels a start still awaiting its
          // checks, which would translate the page once they pass. On an idle page
          // it does nothing.
          if (!isFeatureOn(parsedConfig, "pageTranslation")) {
            manager.stop()
          }
        })
      : () => {}

  const cleanupTranslationShortcut = await bindTranslationShortcutKey(manager)

  const cleanupTranslationModeShortcut = await bindTranslationModeShortcutKey()

  const cleanupTranslationHubShortcut = await bindTranslationHubShortcutKey()

  const cleanupSidePanelShortcuts = await bindSidePanelShortcutKeys()

  const cleanupSidePanelSelection = await bindSidePanelSelectionForwarding()

  const cleanupLiveCaptionsNotices = setupLiveCaptionsNotices()

  const detectAndReportPageLanguage = async (url: string) => {
    const generation = ++detectionGeneration
    setDetectedPageLanguage(undefined)
    const { detectedCodeOrUnd } = await detectPageLanguageLightweight()
    if (generation === detectionGeneration && url === window.location.href) {
      setDetectedPageLanguage({ url, code: detectedCodeOrUnd })
    }
    void sendMessage("reportDetectedPageLanguage", { url, detectedCodeOrUnd })
  }

  // For late-loading iframes: check if translation is already enabled for this tab
  let translationEnabled = false
  try {
    translationEnabled = await sendMessage("getEnablePageTranslationFromContentScript", undefined)
  } catch (error) {
    // Extension context may be invalidated during update, proceed without auto-start
    log.error("Failed to check translation state", { error })
  }
  if (translationEnabled) {
    void manager.start()
  }

  const handleUrlChange = async (from: string, to: string) => {
    if (from !== to) {
      detectionGeneration += 1
      setDetectedPageLanguage(undefined)
      log.debug("URL changed", { from, to })
      if (manager.isActive) {
        if (areSamePageTranslationOrigin(from, to)) {
          // Same-document route change: keep the session and wrappers
          // mounted — the MutationObserver walks the new route's DOM as the
          // router inserts it. Site CSS is swapped for the new path;
          // persistent DOM keeps its old walk decisions (accepted tradeoff,
          // see refreshSiteRuleCSS).
          await manager.refreshSiteRuleCSS()
        } else {
          manager.stop()
        }
      }
      // Only the top frame should detect and set language to avoid race conditions from iframes
      if (window === window.top) {
        await detectAndReportPageLanguage(to)
      }
    }
  }

  const handleExtensionUrlChange = (e: any) => {
    const { from, to } = e.detail
    void handleUrlChange(from, to)
  }
  window.addEventListener("extension:URLChange", handleExtensionUrlChange)

  // Listen for translation state changes from background
  const cleanupTranslationStateListener = onMessage("askManagerToTogglePageTranslation", (msg) => {
    const { enabled, analyticsContext } = msg.data
    if (enabled === manager.isActive) return
    if (enabled) {
      void manager.start(window === window.top ? analyticsContext : undefined)
    } else {
      // Invariant: every sender of askManagerToTogglePageTranslation with
      // enabled=false is a user surface (popup button, floating button,
      // context menu) — the auto-translation path only ever sends
      // enabled=true — so a disable here is always user-initiated.
      manager.stop({ userInitiated: true })
    }
  })

  const cleanupFrameTranslationStateListener =
    window === window.top
      ? () => {}
      : onMessage("notifyTranslationStateChanged", (msg) => {
          const { enabled } = msg.data
          if (enabled === manager.isActive) return
          if (enabled) {
            void manager.start()
          } else {
            manager.stop()
          }
        })

  const cleanupDetectedLanguageRefreshListener =
    window === window.top
      ? onMessage("refreshDetectedPageLanguage", () => {
          void detectAndReportPageLanguage(window.location.href)
        })
      : () => {}

  // The popup sends this to the top frame only. Frames translate on their own and
  // keep their own verdicts, so the panel covers the top frame and says so.
  const cleanupPageDiagnosisListener =
    window === window.top
      ? onMessage("togglePageTranslationDiagnostics", () => togglePageDiagnosisPanel())
      : () => {}

  ctx.onInvalidated(() => {
    cleanupUrlListener()
    stopLiveCaptions()
    teardownNodeTranslation()
    cleanupPageTranslationTriggers()
    cleanupConfigWatch()
    cleanupTranslationShortcut()
    cleanupTranslationModeShortcut()
    cleanupTranslationHubShortcut()
    cleanupSidePanelShortcuts()
    cleanupSidePanelSelection()
    cleanupLiveCaptionsNotices()
    cleanupTranslationStateListener()
    cleanupFrameTranslationStateListener()
    cleanupDetectedLanguageRefreshListener()
    cleanupPageDiagnosisListener()
    closePageDiagnosisPanel()
    window.removeEventListener("extension:URLChange", handleExtensionUrlChange)
    window.__READ_FROG_HOST_INJECTED__ = false
    clearEffectiveSiteControlUrl()
  })

  // Only the top frame should detect and set language to avoid race conditions from iframes
  if (window === window.top) {
    await detectAndReportPageLanguage(window.location.href)
  }
}
