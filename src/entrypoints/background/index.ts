import "@/utils/zod-config"
import type { Config, UiLanguage } from "@/types/config/config"
import { browser, defineBackground } from "#imports"
import { env } from "@/env"
import { storageAdapter } from "@/utils/atoms/storage-adapter"
import { getFreeTranslateProviderId } from "@/utils/config/free-translate-provider"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import { startPhoneVisibility } from "@/utils/control-visibility"
import { initI18n, setUiLanguage } from "@/utils/i18n"
import { ensureInstalledAtRecorded } from "@/utils/install-time"
import { createLogger } from "@/utils/logging/logger"
import { setupBackgroundLogging } from "@/utils/logging/setup-background"
import { onMessage, sendMessage } from "@/utils/message"
import { openOptionsPage } from "@/utils/navigation"
import { SessionCacheGroupRegistry } from "@/utils/session-cache/session-cache-group-registry"
import { isSidePanelEnabled } from "@/utils/side-panel"
import { ensureRemoteSiteRulesLoaded } from "@/utils/site-rules/active"
import { runAiSegmentSubtitles } from "./ai-segmentation"
import { captureSidePanelEventInBackground } from "./analytics"
import { dispatchBackgroundStreamPort } from "./background-stream"
import { initializeActionIcons, registerActionIconListeners } from "./browser-action-icon"
import { claimBuiltInAiAutoPrompt } from "./built-in-ai-auto-prompt"
import { dispatchChatPort, setupChatMessageHandlers } from "./chat"
import { refreshChatBadge } from "./chat/badge"
import { startChatFollowUp } from "./chat/follow-up"
import { ensureInitializedConfig, isFreshInstalledConfig } from "./config"
import { setUpConfigBackup } from "./config-backup"
import { setupConfigSync, syncConfigAfterUpdate } from "./config-sync"
import { setupConnectedAppsHandlers } from "./connected-apps"
import { initializeContextMenu, registerContextMenuListeners } from "./context-menu"
import {
  cleanupAllAiSegmentationCache,
  cleanupAllSummaryCache,
  cleanupAllTranslationCache,
  setUpDatabaseCleanup,
} from "./db-cleanup"
import { setupDiagnosticsHandlers } from "./diagnostics"
import { setupDifficultWordsHandlers } from "./difficult-words"
import { setupEdgeTTSMessageHandlers } from "./edge-tts"
import { setupFeatureUsedEventHandlers } from "./feature-used-event"
import { setupGlossaryMessageHandlers } from "./glossary"
import { setupHostedAiStatusHandler } from "./hosted-ai-status"
import { setupIframeInjection } from "./iframe-injection"
import { dispatchImageTranslationPort, setupImageTranslationHandlers } from "./image-translation"
import { createInPagePanels, setupInPagePanelMessageHandler } from "./in-page-panel"
import { setupInPagePopupMessageHandler } from "./in-page-popup"
import { setupLLMGenerateTextMessageHandlers } from "./llm-generate-text"
import { dispatchMangaPort, setupMangaHandlers } from "./manga"
import { initMockData } from "./mock-data"
import { newUserGuide } from "./new-user-guide"
import { setupNotebasePendingSaveProcessor } from "./notebase-pending-save"
import { setupPageTranslationHandlers } from "./page-translation"
import { setupPdfReaderHandoff } from "./pdf-reader-handoff"
import { joinPopupModeSwitch, setupPopupModeSwitchHandler } from "./popup-mode-switch"
import { proxyFetch } from "./proxy-fetch"
import { setupSelectionToolbarHiddenUntilReload } from "./selection-toolbar-hidden"
import { setupSidePanelMessageHandler, syncSidePanelEnabled } from "./side-panel"
import { setupSiteIntroHandlers } from "./site-intro"
import { setUpSiteRulesUpdate } from "./site-rules-update"
import { setupSubtitlesTranslationHandlers } from "./subtitles-translation"
import { translationMessage } from "./translation-signal"
import { setupTTSPlaybackMessageHandlers } from "./tts-playback"
import { setupUninstallSurvey } from "./uninstall-survey"
import { setupVideoSummaryHandlers } from "./video-summary"

const log = createLogger("background")

export default defineBackground({
  type: "module",
  main: () => {
    // First, so nothing below logs before the local log is there to keep it.
    setupBackgroundLogging()
    setupDiagnosticsHandlers()
    log.debug("Hello background!", { id: browser.runtime.id })

    browser.runtime.onInstalled.addListener(async (details) => {
      // First, and for every reason rather than just "install": this is the only place the
      // install time is ever recorded, and it must not be lost to a service worker dying
      // during the slower work below.
      await ensureInstalledAtRecorded()

      // Before the guide tab opens below: its steps send people to the popup.
      if (details.reason === "install") {
        await joinPopupModeSwitch().catch((error: unknown) => {
          log.warn("Could not draw this install's experiment arm", { error })
        })
      }

      await ensureInitializedConfig()

      // Open tutorial page when extension is installed. `from=install` tells
      // fresh installs apart from other visits in the website's guide analytics.
      if (details.reason === "install") {
        await browser.tabs.create({
          url: `${env.WXT_WEBSITE_URL}/guide/step-1?from=install`,
        })
      }

      // Deliberately last: probing Google Translate can hang for seconds on networks that
      // block it, and nothing above should wait for that. Awaiting inside the listener
      // keeps the service worker alive until the probe settles. A fresh config translates
      // with Built-in AI, which a guest cannot run, so the guide tab opened above and the
      // guest's sign-in prompt both need the free provider soon: probe now, while the user
      // reads the guide, rather than when they first click translate.
      if (await isFreshInstalledConfig()) {
        await getFreeTranslateProviderId()
      }

      // Clear blog cache on extension update to fetch latest blog posts
      if (details.reason === "update") {
        log.info("Extension updated, clearing blog cache")
        await SessionCacheGroupRegistry.removeCacheGroup("blog-fetch")
        // A new version may read what an older one could not: one cloud sync.
        syncConfigAfterUpdate()
      }
    })

    onMessage("getFreeTranslateProviderId", () => getFreeTranslateProviderId())
    onMessage("claimBuiltInAiAutoPrompt", () => claimBuiltInAiAutoPrompt())

    onMessage("openPage", async (message) => {
      const { url, active } = message.data
      log.debug("openPage", { url, active })
      await browser.tabs.create({ url, active: active ?? true })
    })

    onMessage("openOptionsPage", async (message) => {
      log.debug("openOptionsPage", { data: message.data })
      await openOptionsPage(message.data)
    })

    const inPagePanels = createInPagePanels()
    setupInPagePanelMessageHandler({
      panels: inPagePanels,
      registerMessageHandler: onMessage,
      tabs: browser.tabs,
    })
    setupInPagePopupMessageHandler({
      registerMessageHandler: onMessage,
      windows: browser.windows,
      tabs: browser.tabs,
    })
    setupSidePanelMessageHandler({
      extensionBrowser: browser,
      registerMessageHandler: onMessage,
      inPage: inPagePanels,
      // Only an open panel answers; with none open the send fails and is dropped.
      notifyToolRequested: () => {
        void sendMessage("sidePanelToolRequested", undefined).catch(() => {})
      },
      startFollowUp: startChatFollowUp,
      onFollowUpSent: ({ card }, shown) => {
        // The website records the questions its own buttons send.
        if (!card) return
        void captureSidePanelEventInBackground({
          event: "chat_follow_up_sent",
          properties: {
            card: card.source.kind,
            ...(card.source.kind === "action" && { action_id: card.source.actionId }),
            shown,
          },
        })
      },
      onHighlightsChatOpened: (count, shown) => {
        void captureSidePanelEventInBackground({
          event: "chat_highlights_opened",
          properties: { count, shown },
        })
      },
    })

    onMessage("aiSegmentSubtitles", async (message) => {
      try {
        return await runAiSegmentSubtitles(message.data)
      } catch (error) {
        log.error("aiSegmentSubtitles failed", { error })
        throw error
      }
    })

    browser.runtime.onConnect.addListener((port) => {
      const taken =
        dispatchBackgroundStreamPort(port) ||
        dispatchMangaPort(port) ||
        dispatchImageTranslationPort(port)
      if (!taken) dispatchChatPort(port)
    })
    setupChatMessageHandlers(() => backgroundReady)

    onMessage("clearAllTranslationRelatedCache", async () => {
      await cleanupAllTranslationCache()
      await cleanupAllSummaryCache()
    })

    onMessage("clearAiSegmentationCache", async () => {
      await cleanupAllAiSegmentationCache()
    })

    newUserGuide()
    setupFeatureUsedEventHandlers()
    setupPopupModeSwitchHandler()
    translationMessage()
    registerActionIconListeners()

    // Initialize action icons asynchronously
    void initializeActionIcons()

    // Synchronous: all translation and summary handlers register in the first turn of
    // the SW so wake-triggering messages are never dropped during init.
    setupPageTranslationHandlers()
    setupSubtitlesTranslationHandlers()
    setupVideoSummaryHandlers()
    void setUpDatabaseCleanup()
    setUpConfigBackup()
    setUpSiteRulesUpdate()
    void ensureRemoteSiteRulesLoaded()

    // Start config and i18n initialization without delaying synchronous listener
    // registration. Consumers that materialize localized config-derived data await
    // this shared barrier before reading it.
    let currentUiLanguage: UiLanguage | undefined
    let currentSidePanelEnabled: boolean | undefined
    let sidePanelSync: Promise<void> = Promise.resolve()
    const backgroundReady = (async () => {
      const config = await ensureInitializedConfig()
      if (config) {
        await startPhoneVisibility(config).catch((error: unknown) => {
          log.warn("Could not start off what this phone hides", { error })
        })
      }
      currentUiLanguage = config?.uiLanguage ?? "auto"
      currentSidePanelEnabled = config ? isSidePanelEnabled(config) : false
      await syncSidePanelEnabled({
        extensionBrowser: browser,
        enabled: currentSidePanelEnabled,
      })
      await initI18n(currentUiLanguage)
    })()

    // Register context menu listeners synchronously
    // This ensures listeners are registered before Chrome completes initialization
    registerContextMenuListeners(() => backgroundReady, inPagePanels)
    // Synchronously too; it syncs nothing before the config is initialized.
    setupConfigSync(() => backgroundReady)

    proxyFetch()
    setupHostedAiStatusHandler()
    setupDifficultWordsHandlers()
    setupGlossaryMessageHandlers()
    setupNotebasePendingSaveProcessor(() => backgroundReady)
    setupConnectedAppsHandlers()
    setupEdgeTTSMessageHandlers()
    setupLLMGenerateTextMessageHandlers()
    setupTTSPlaybackMessageHandlers()
    void initMockData()

    // Setup on-demand iframe injection after page translation is enabled.
    setupIframeInjection()
    setupSelectionToolbarHiddenUntilReload()
    setupPdfReaderHandoff()
    setupSiteIntroHandlers()
    setupMangaHandlers()
    setupImageTranslationHandlers()

    // i18n bootstrap for the non-React background context. Runs after the synchronous
    // listener registration above (MV3 requires listeners before the first await). The
    // context menu and the uninstall-survey URL both read the UI language at registration
    // time, so they must be created AFTER initI18n or they freeze in the wrong language.
    void (async () => {
      await backgroundReady
      void initializeContextMenu()
      await setupUninstallSurvey()
    })()

    // Keep background-resolved strings in the selected language when it changes.
    // The context menu re-creates itself via its own config watcher
    // (registerContextMenuListeners), so here we only drive the i18next singleton and
    // re-set the frozen (localized) uninstall-survey URL.
    storageAdapter.watch<Config>(CONFIG_STORAGE_KEY, (newConfig) => {
      void (async () => {
        await backgroundReady
        // The panel syncs on a chain of its own, never awaited here: a slow setOptions would
        // let a newer config's language land first and this older one's undo it.
        const nextSidePanelEnabled = isSidePanelEnabled(newConfig)
        if (nextSidePanelEnabled !== currentSidePanelEnabled) {
          currentSidePanelEnabled = nextSidePanelEnabled
          sidePanelSync = sidePanelSync.then(() =>
            syncSidePanelEnabled({
              extensionBrowser: browser,
              enabled: nextSidePanelEnabled,
            }),
          )
          // Chat's count of what waits shows only while the panel can be opened.
          void refreshChatBadge()
        }
        if (newConfig.uiLanguage === currentUiLanguage) return
        currentUiLanguage = newConfig.uiLanguage
        await setUiLanguage(newConfig.uiLanguage)
        await setupUninstallSurvey()
      })()
    })
  },
})
