import type {
  ImageTranslationKind,
  VocabEvent,
  VocabJudgeBlock,
  VocabLang,
} from "@read-frog/api-contract"
import type { LanguageTag } from "@read-frog/definitions"
import type { DifficultWordsFrameCommand, DifficultWordsFrameEvent } from "./difficult-words/frames"
import type {
  DifficultWordLemmaChange,
  DifficultWordSeen,
  DifficultWordsJudgeResponse,
  DifficultWordsTabState,
  DifficultWordsThresholdChange,
} from "./difficult-words/types"
import type { GuideDictionaryNotebaseCompletionInput } from "./guide/dictionary-notebase"
import type { PanelTarget } from "@/entrypoints/sidepanel/host/types"
import type { SidePanelToolId, SidePanelToolRequest } from "@/entrypoints/sidepanel/tools"
import type {
  BuiltInAiPromptEvent,
  DifficultWordsLevelEvent,
  FeatureUsageContext,
  FeatureUsedEventProperties,
  SidePanelAnalyticsEvent,
  SiteIntroAction,
  TranslationModeChangedEvent,
} from "@/types/analytics"
import type {
  BackgroundGenerateTextPayload,
  BackgroundGenerateTextResponse,
} from "@/types/background-generate-text"
import type { Config } from "@/types/config/config"
import type { ConfigMeta } from "@/types/config/meta"
import type { TranslationTextFormat } from "@/types/config/translate"
import type { EdgeTTSHealthStatus } from "@/types/edge-tts"
import type { ProviderRequestRouting } from "@/types/hosted-request"
import type { ProxyRequest, ProxyResponse } from "@/types/proxy-fetch"
import type {
  TTSPlaybackStartRequest,
  TTSPlaybackStartResponse,
  TTSPlaybackStopRequest,
} from "@/types/tts-playback"
import type { TTSSynthesizeRequest, TTSSynthesizeWireResponse } from "@/types/tts-synthesize"
import type { ActivePage, PageState } from "@/utils/chat/page-state"
import type {
  ChatActionSubject,
  ChatConversationSnapshot,
  ChatConversationSummary,
  ChatFollowUpRequest,
  ChatFollowUpResult,
  ChatHighlightsOpenResult,
  ChatToolCatalog,
  PageHighlight,
} from "@/utils/chat/types"
import type { ConfigSyncPlan } from "@/utils/config-sync/scheduler"
import type { ConfigSyncRequestOutcome } from "@/utils/config-sync/service"
import type { FreeTranslateProviderId } from "@/utils/config/free-translate-provider"
import type {
  ConnectedAppDisconnectResult,
  ConnectedAppProbeRequest,
  ConnectedAppProbeResult,
  ConnectedAppQueryRequest,
  ConnectedAppQueryResult,
  ConnectedAppSavePayload,
  ConnectedAppSaveResult,
  MaimemoNotepadCreateResult,
  MaimemoNotepadsResult,
} from "@/utils/connected-apps/types"
import type { SelectionMenuAction } from "@/utils/context-menu"
import type { DiagnosticsReport } from "@/utils/diagnostics/report"
import type { GlossarySnapshot } from "@/utils/glossary/active-matcher"
import type { MatchedTerm } from "@/utils/glossary/types"
import type { HostedAiStatus } from "@/utils/hosted-ai/types"
import type { ReadablePage } from "@/utils/html-to-markdown"
import type { ImageTranslationPlan } from "@/utils/image-translation/protocol"
import type { InPagePanelHostInfo, InPagePanelPush } from "@/utils/in-page-panel"
import type { InPagePopupHostInfo } from "@/utils/in-page-popup"
import type { LogRecord } from "@/utils/logging/logger"
import type { ForwardingLogContext } from "@/utils/logging/stored-record"
import type {
  MangaAdaptation,
  MangaPageRead,
  MangaPictureAddress,
  MangaPictureFile,
  MangaPrepareResult,
  MangaReadFailure,
  MangaTabChange,
  MangaTabMemory,
  MangaTabState,
} from "@/utils/manga/protocol"
import type { PdfReadFailure } from "@/utils/pdf-reader-handoff/read-pdf"
import type { PdfHandoffTarget } from "@/utils/pdf-reader-handoff/viewer-button"
import type { PromptableProviderRef, SerializableProviderRef } from "@/utils/providers/provider-ref"
import type { EdgeTTSVoice } from "@/utils/server/edge-tts/types"
import type { SiteIntroId } from "@/utils/site-intro/registry"
import { defineExtensionMessaging } from "@webext-core/messaging"

export type SidePanelToggleResult =
  | { ok: true; action: "opened" | "closed" }
  /** No tab sent it, or the panel neither opened nor closed: in the page, it can't show there. */
  | { ok: false; reason: "missing-tab" | "toggle-failed" }

interface ProtocolMap {
  // navigation
  openPage: (data: { url: string; active?: boolean }) => void
  openOptionsPage: (data?: { route?: `/${string}` }) => void
  /**
   * A page's new text selection, for the side panel's Translate tool while it follows the
   * page: the browser's own panel hears it, and the background hands it to the panel in the
   * sender's page.
   */
  sidePanelSelectionChanged: (data: { text: string }) => void
  /**
   * Opens or closes the side panel for the sender's tab, or for `tab`, which the popup names: the
   * browser's own where the background can open it, the one in the page elsewhere
   * (background/side-panel.ts). Without a `windowId`, the one in the page.
   */
  toggleSidePanel: (data?: { tab: { id: number; windowId?: number } }) => SidePanelToggleResult
  /** The page's Translate shortcut: shows Translate in the side panel for the sender's tab. */
  openSidePanelTool: (data: { tool: SidePanelToolId }) => boolean
  /** The tool this window's panel was asked to show, if it still waits; it is then gone. */
  takeSidePanelTool: (data: { windowId: number }) => SidePanelToolRequest | null
  /** To an open panel: a tool was asked for, to take with `takeSidePanelTool`. */
  sidePanelToolRequested: () => void
  /**
   * From the browser's own panel of `windowId`, as it is right-clicked: the menu about to open is
   * its own. Its click doesn't say which window's panel it was opened in, and on macOS a right-click
   * doesn't make its window the focused one.
   */
  sidePanelMenuOpened: (data: { windowId: number }) => void
  /**
   * To the browser's own panels: an item of the right-click menu of a selection in the panel of
   * `windowId` was picked.
   */
  sidePanelMenuAction: (data: { windowId: number; action: SelectionMenuAction }) => void
  /**
   * A question asked under a selection toolbar card in the side panel, from the card's footer:
   * Chat answers it as it does `chatFollowUp`'s, about `page`, the page beside the panel, in the
   * panel `target` it was asked in.
   */
  sidePanelChatFollowUp: (data: {
    request: ChatFollowUpRequest
    page: ActivePage | null
    target: PanelTarget
  }) => ChatFollowUpResult
  /**
   * A question asked under a selection toolbar card, from the card's footer, or by a page of
   * readfrog.app: Chat answers it in a new conversation, which starts with the card if there is
   * one, in the side panel for the sender's tab: Chrome's in its window, or the one in its page.
   */
  chatFollowUp: (data: ChatFollowUpRequest) => ChatFollowUpResult
  /**
   * Annotation mode's Ask Chat, from its pill: Chat opens in a new conversation in the side
   * panel for the sender's tab, and sends nothing. `count` is how many annotations are drawn on it.
   */
  openChatWithHighlights: (data: { count: number }) => ChatHighlightsOpenResult
  /**
   * From the options page: Chat opens in the side panel beside it, in a new conversation, and asks
   * what the AI action should do. It sends nothing.
   */
  openChatForAction: (data: { subject: ChatActionSubject }) => ChatHighlightsOpenResult
  /**
   * To a tab's top frame, from the side panel's Chat: what is highlighted on its page, by the
   * reader's annotations and by a readfrog.app page's own pens, drawn or not.
   */
  getPageHighlights: () => PageHighlight[]
  // The side panel in a page (utils/in-page-panel.ts), and the shell in the page's top frame
  // that shows it (content-runtime/side/in-page-panel.ts).
  /**
   * To a tab's top frame: open the panel, or close it if it is open; says which it did, or that
   * the page can't show it.
   */
  toggleInPagePanel: (data: { token: string }) => "opened" | "closed" | "unavailable"
  /** To a tab's top frame: open the panel if it is closed, and hand it `pushes`. False where it can't show. */
  showInPagePanel: (data: { token: string; pushes: InPagePanelPush[] }) => boolean
  /** To a tab's top frame: hand its open panel `push`; dropped while the panel is closed. */
  pushToInPagePanel: (data: InPagePanelPush) => void
  /** To a tab's top frame: take the panel off, which the background has let go of already. */
  closeInPagePanel: () => void
  /** From a shell whose panel was closed. */
  inPagePanelClosed: () => void
  /**
   * From a shell as its page is shown: as it loads, back from the back/forward cache, or once a
   * prerendered page is shown. The token of the tab's panel while it is open, for the page to
   * show it with; null while it is closed, and once simple mode has the side panel off.
   */
  getInPagePanelToReopen: () => string | null
  /** From the panel: the tab it is open in; null for a tab with no panel open. */
  getInPagePanelHost: () => InPagePanelHostInfo | null
  /** From the panel: the conversation it shows, kept for its tab. */
  getInPagePanelChat: () => string | null
  setInPagePanelChat: (data: { chatId: string }) => void
  /** From the panel: what Chat reads of the page it is in (utils/chat/page-state.ts). */
  readInPagePanelPageState: () => PageState
  // The popup in a page (utils/in-page-popup.ts), which the floating button shows.
  /** From the floating button in a tab's top frame: the token its popup's hello carries. */
  openInPagePopup: () => string | null
  /** From the floating button whose popup closed, with the token it opened with. */
  inPagePopupClosed: (data: { token: string }) => void
  /** From the popup in a page: the tab it is open in; null for a tab with no popup open. */
  getInPagePopupHost: () => InPagePopupHostInfo | null
  /**
   * From the popup in a page, which can't message its own tab in Firefox and Safari: the
   * background asks the top frame of the sender's tab for it.
   */
  getOwnTabDifficultWordsState: () => DifficultWordsTabState
  setOwnTabDifficultWordsEnabled: (data: { enabled: boolean }) => DifficultWordsTabState
  getOwnTabMangaState: () => MangaTabState
  setOwnTabMangaEnabled: (data: { enabled: boolean }) => MangaTabState
  undoOwnTabMangaAdaptation: () => void
  startOwnTabPicturePicking: () => void
  toggleOwnTabPageTranslationDiagnostics: () => void
  // config
  getInitialConfig: () => Config | null
  // The machine translator a guest can use instead of Built-in AI: Google where this
  // network reaches it, Microsoft otherwise. Probed in the background, once a session.
  getFreeTranslateProviderId: () => FreeTranslateProviderId
  // Automatic page translation may ask to upgrade in a dialog once a browser session; the
  // first ask gets true. Kept in the background: content scripts can't read session storage.
  claimBuiltInAiAutoPrompt: () => boolean
  // Site intro cards (background/site-intro.ts). A card asks right before it would show and
  // shows only on true: the background keeps every intro's record, across tabs.
  claimSiteIntro: (data: { introId: SiteIntroId }) => boolean
  // What someone did with the card. Its button ends the intro for good.
  reportSiteIntroAction: (data: { introId: SiteIntroId; action: SiteIntroAction }) => void
  /** The feature was found without its intro: none shows for it again. No analytics. */
  markSiteIntroOpened: (data: { introId: SiteIntroId }) => void
  // Manga translation (background/manga). The pages go over a port (utils/manga/protocol.ts).
  /** Whether the server lets the account use it (background/manga/access.ts). */
  getMangaAccess: (data?: { fresh?: boolean; anyPage?: boolean }) => boolean
  /** The allowance, asked of the server. */
  fetchMangaUsage: () => MangaPrepareResult
  /** What the sender's tab remembers for its next page. */
  getMangaTabMemory: () => MangaTabMemory
  changeMangaTabMemory: (data: MangaTabChange) => void
  reportMangaBlocked: (data: { ruleId: string; status: number | null }) => void
  /** Keeps the shapes of a chapter's address (utils/manga/adapted-sites.ts). */
  keepAdaptedMangaSite: (data: { shapes: string[] }) => void
  /** Forgets all shapes of the site that one is of. */
  forgetAdaptedMangaSite: (data: { shape: string }) => void
  /** `ruleId`: the built-in rule for the site, which found no page there. */
  reportMangaAdaptation: (data: { result: MangaAdaptation; ruleId: string | null }) => void
  /** How long the reader had a page before them without its translation (side/manga/reader-waits.ts). */
  reportMangaPageRead: (data: MangaPageRead) => void
  /** Puts the canvas recorder into the sender's page, where the site is one that has it. */
  recordMangaCanvases: () => void
  /** A picture's file that the page may not fetch, or has yet to. */
  fetchMangaImageBytes: (data: MangaPictureAddress) => MangaPictureFile | MangaReadFailure
  // to a tab's top frame, for the popup
  getMangaTabState: () => MangaTabState
  setMangaEnabled: (data: { enabled: boolean }) => MangaTabState
  undoMangaAdaptation: () => void
  // Picture translation (background/image-translation). A picture goes over a port
  // (utils/image-translation/protocol.ts).
  getImageTranslationPlan: (data: { fresh: boolean }) => ImageTranslationPlan | null
  /**
   * To a tab's top frame: an item of a picture's right-click menu was picked. `address` is all the
   * menu says of the picture; the page knows which one was right-clicked. `inFrame`: it is in a
   * frame, which no part of ours that translates pictures runs in.
   */
  translatePictureFromContextMenu: (data: {
    kind: ImageTranslationKind
    address: string
    inFrame: boolean
  }) => void
  /** To a tab's top frame, from the popup: the reader picks a picture on the page. */
  startPicturePicking: () => void
  /** From a tab's page: whether manga translation is on in it, for the right-click menu. */
  mangaPageChanged: (data: { on: boolean }) => void
  // glossary — the terms live in IndexedDB, which a content script cannot open,
  // so it asks the background once per page and compiles a matcher locally.
  // `url` says which page is asking; glossaries scoped to other sites are left
  // out of the answer rather than filtered on arrival.
  getGlossarySnapshot: (data: {
    url: string | undefined
    targetLang: LanguageTag
  }) => Promise<GlossarySnapshot>
  // translation state
  getEnablePageTranslationFromContentScript: () => Promise<boolean>
  tryToSetEnablePageTranslationByTabId: (data: {
    tabId: number
    enabled: boolean
    analyticsContext?: FeatureUsageContext<"page_translation">
  }) => void
  tryToSetEnablePageTranslationOnContentScript: (data: {
    enabled: boolean
    analyticsContext?: FeatureUsageContext<"page_translation">
  }) => void
  setAndNotifyPageTranslationStateChangedByManager: (data: {
    enabled: boolean
    url?: string
    userInitiated?: boolean
  }) => void
  notifyTranslationStateChanged: (data: { enabled: boolean }) => void
  ensureIframeHostContentInjected: (data: { tabId?: number }) => void
  injectCurrentIframesAfterTopFrameNodeTranslation: () => void
  activateSameOriginIframeSelectionRuntime: () => boolean
  // The url of the tab a frame is in: a frame can't read it when the page
  // around it is on another site.
  getSenderTabUrl: () => string | null
  // `languages`: every listed language the page's main language can be read as, see
  // `getMainLanguages`. The first one is the page's language.
  reportDetectedPageLanguage: (data: { languages: readonly LanguageTag[]; url: string }) => void
  refreshDetectedPageLanguage: () => void
  getDetectedCode: () => LanguageTag
  detectedPageLanguageChanged: (data: { detectedCode: LanguageTag }) => void
  // ask host to start page translation
  askManagerToTogglePageTranslation: (data: {
    enabled: boolean
    analyticsContext?: FeatureUsageContext<"page_translation">
  }) => void
  // `fromEbookSection`: the menu was opened in a book section of the ebook
  // reader, which relays its selection to the receiving top frame.
  openSelectionTranslationFromContextMenu: (data: {
    selectionText: string
    fromEbookSection?: boolean
  }) => void
  openSelectionCustomActionFromContextMenu: (data: {
    actionId: string
    selectionText: string
    fromEbookSection?: boolean
  }) => void
  readAloudSelectionFromContextMenu: (data: {
    selectionText: string
    fromEbookSection?: boolean
  }) => void
  // The selection toolbar's "Until I reload this page", kept for the whole tab
  hideSelectionToolbarUntilReload: () => void
  isSelectionToolbarHiddenUntilReload: () => boolean
  selectionToolbarHiddenUntilReload: () => void
  // popup → the tab's top frame: open or close the "Diagnose this page" panel
  togglePageTranslationDiagnostics: () => void
  // analytics
  trackFeatureUsedEvent: (data: FeatureUsedEventProperties) => void
  trackBuiltInAiPromptEvent: (data: BuiltInAiPromptEvent) => void
  trackSidePanelEvent: (data: SidePanelAnalyticsEvent) => void
  trackDifficultWordsLevelEvent: (data: DifficultWordsLevelEvent) => void
  trackTranslationModeChangedEvent: (data: TranslationModeChangedEvent) => void
  // The popup opened in an install that has an arm of the experiment, and showed that arm or,
  // while the experiment isn't known to run, the icon (background/popup-mode-switch.ts)
  popupModeSwitchShown: (data: { armShown: boolean }) => void
  // user guide
  pinStateChanged: (data: { isPinned: boolean }) => void
  getPinState: () => boolean
  returnPinState: (data: { isPinned: boolean }) => void
  guideDictionaryNotebaseStateChanged: (data: { completed: boolean }) => void
  completeGuideDictionaryNotebase: (data: GuideDictionaryNotebaseCompletionInput) => void
  // request
  enqueueTranslateRequest: (
    data: ProviderRequestRouting & {
      text: string
      langConfig: Config["language"]
      scheduleAt: number
      hash: string
      textFormat?: TranslationTextFormat
      // Source line breaks are semantic (newline-preserving container or typed
      // input); providers whose transport collapses "\n" must protect them.
      preserveLineBreaks?: boolean
      webTitle?: string | null
      webDescription?: string | null
      webContent?: string | null
      webSummary?: string | null
      // Page-translation session this request belongs to; scopes the request
      // for cancelPageTranslationRequests. Absent for non-page requests
      // (input/selection translation), which are never cancellable.
      sessionId?: string
      forceRetranslation?: boolean
      // Glossary terms the SENDER found in `text`. Resolved where the page URL
      // is known, so a glossary scoped to this site reaches the prompt and one
      // scoped elsewhere does not — the background serves every tab and cannot
      // tell them apart. Passing `[]` means "nothing matched", which is not the
      // same as omitting the field: omitting it lets the background fall back to
      // resolving unscoped glossaries itself.
      glossaryTerms?: MatchedTerm[]
      // Which glossary revision `glossaryTerms` was read from. A batch can hold
      // requests resolved either side of an edit made while the page was still
      // translating; without this the background would settle a disagreement by
      // message arrival order, which is a coin flip. See
      // `mergeBatchGlossaryTerms`.
      glossaryRevision?: number
    },
  ) => Promise<string>
  // Drain queued/in-flight page-translation requests of one session (#1881).
  // The background composes the scope as `${sender.tab.id}:${sessionId}`, so a
  // tab can only ever cancel its own requests.
  cancelPageTranslationRequests: (data: { sessionId: string }) => void
  getOrGenerateWebPageSummary: (
    data: ProviderRequestRouting<PromptableProviderRef> & {
      webTitle: string
      webContent: string
    },
  ) => Promise<string | null>
  enqueueSubtitlesTranslateRequest: (data: {
    text: string
    langConfig: Config["language"]
    providerRef: SerializableProviderRef
    scheduleAt: number
    hash: string
    webTitle?: string | null
    webDescription?: string | null
    summary?: string | null
    // See `enqueueTranslateRequest`.
    glossaryTerms?: MatchedTerm[]
    glossaryRevision?: number
  }) => Promise<string>
  // The translation cache itself, by a key the asker makes, whatever made the translation.
  getCachedTranslation: (data: { hash: string }) => Promise<string | null>
  cacheTranslation: (data: { hash: string; translation: string }) => Promise<void>
  // A machine translation of one line, shown until the AI one arrives; its own
  // queue, so a pause on the AI provider's does not hold it.
  translateSubtitleWithMachine: (data: {
    text: string
    langConfig: Config["language"]
    hash: string
  }) => Promise<string>
  getSubtitlesSummary: (data: {
    videoTitle: string
    subtitlesContext: string
    providerRef: PromptableProviderRef
  }) => Promise<string | null>
  getCachedVideoSummary: (data: {
    transcript: string
    targetLanguage: string
    providerRef: PromptableProviderRef
  }) => Promise<string | null>
  saveVideoSummary: (data: {
    transcript: string
    targetLanguage: string
    providerRef: PromptableProviderRef
    summary: string
  }) => Promise<void>
  backgroundGenerateText: (
    data: BackgroundGenerateTextPayload,
  ) => Promise<BackgroundGenerateTextResponse>
  // AI subtitle segmentation
  aiSegmentSubtitles: (data: {
    jsonContent: string
    providerRef: PromptableProviderRef
    recut?: boolean
  }) => Promise<string>
  // Hosted AI availability. Owned by the background because one response covers
  // every feature and tier — so it can be cached and shared across tabs — and
  // because content scripts cannot read the session storage that cache lives in.
  // Null means "no verdict" (fetch failed); callers fail open on it.
  getHostedAiStatus: () => Promise<HostedAiStatus | null>
  // difficult words. The background owns the server traffic: whether
  // the reader is signed in, answered without a request, and the queue of what
  // they did with marked words, which must outlive the page it happened on.
  getDifficultWordsSignedIn: () => boolean
  // `events` are queued first, so the blocks are judged with them counted. An
  // undo among them waits for the request carrying the record it takes back.
  // `ask`: the page may still ask the reader about words, so the server picks some.
  judgeDifficultWords: (data: {
    own?: LanguageTag
    blocks: VocabJudgeBlock[]
    events?: VocabEvent[]
    ask?: boolean
  }) => DifficultWordsJudgeResponse
  recordDifficultWordEvents: (data: { events: VocabEvent[] }) => void
  // Marked words the reader saw: each lemma goes once a UTC day, with the next request.
  recordDifficultWordsSeen: (data: { seen: DifficultWordSeen[] }) => void
  broadcastDifficultWordLemma: (data: DifficultWordLemmaChange) => void
  // The reader picked a level, in a page or the settings: every tab judges the language again.
  broadcastDifficultWordsLevel: (data: { lang: VocabLang; v: number }) => void
  // The reader is not learning a language (`skipped`), or takes that back: the other tabs follow.
  broadcastDifficultWordsNotLearning: (data: { lang: VocabLang; skipped: boolean }) => void
  // to a tab's top frame
  difficultWordLemmaChanged: (data: DifficultWordLemmaChange) => void
  difficultWordsThresholdChanged: (data: DifficultWordsThresholdChange) => void
  getDifficultWordsState: () => DifficultWordsTabState
  setDifficultWordsEnabled: (data: { enabled: boolean }) => DifficultWordsTabState
  // Marking stays on in a tab, as the page translation does, while it stays on
  // the site it was switched on for: the top frame of each page it loads asks.
  getDifficultWordsTabMarking: () => boolean
  setDifficultWordsTabMarking: (data: { enabled: boolean }) => void
  // A book section of the readfrog.app ebook reader, a frame, marks its own
  // words for the page's marking in the top frame (utils/difficult-words/frames.ts).
  // The background passes on what each says, naming the frame to the page.
  sendDifficultWordsFrameEvent: (data: {
    instance: string
    event: DifficultWordsFrameEvent
  }) => void
  difficultWordsFrameEvent: (data: {
    frameId: number
    instance: string
    event: DifficultWordsFrameEvent
  }) => void
  // `target` null: to every frame of the tab.
  sendDifficultWordsFrameCommand: (data: {
    target: { frameId: number; instance: string } | null
    command: DifficultWordsFrameCommand
  }) => void
  difficultWordsFrameCommand: (data: {
    instance?: string
    command: DifficultWordsFrameCommand
  }) => void
  // cloud sync of the config. The background does all of it; the popup and the
  // options page pass the plan they just read, when they have one.
  configSyncOpened: (data: { plan?: ConfigSyncPlan | null }) => void
  configSyncNow: (data: { plan?: ConfigSyncPlan | null }) => ConfigSyncRequestOutcome
  configSyncSetEnabled: (data: {
    enabled: boolean
    plan?: ConfigSyncPlan | null
  }) => ConfigSyncRequestOutcome | null
  configSyncDismissNotice: (data: { notice: "accountSwitched" }) => void
  // The recovery page's reset: this browser starts over, as on a fresh
  // install, and sends nothing to the cloud for it.
  resetConfigForReinstall: (data: { config: Config }) => void
  // What Google Drive sync brings: the background writes it, as no change the
  // user made (`writeConfigFromDrive`).
  writeConfigFromGoogleDrive: (data: { config: Config; meta: Partial<ConfigMeta> }) => void
  // network proxy
  backgroundFetch: (data: ProxyRequest) => Promise<ProxyResponse>
  // Anki and Maimemo, which only the background calls (background/connected-apps.ts). A save's
  // payload and a query each come in an object of their own: TypeScript reduces the union of
  // every message's data here, and past a size this map is close to it gives up (TS2590, "too
  // complex to represent"). Their unions as they are put it over (2026-12-17).
  saveToConnectedApp: (data: {
    payload: ConnectedAppSavePayload
  }) => Promise<ConnectedAppSaveResult>
  probeConnectedApp: (data: ConnectedAppProbeRequest) => Promise<ConnectedAppProbeResult>
  queryConnectedApp: (data: {
    request: ConnectedAppQueryRequest
  }) => Promise<ConnectedAppQueryResult>
  disconnectMaimemo: () => Promise<ConnectedAppDisconnectResult>
  listMaimemoNotepads: () => Promise<MaimemoNotepadsResult>
  createMaimemoNotepad: (data: {
    notepad: { title: string; brief: string }
  }) => Promise<MaimemoNotepadCreateResult>
  // local log — the background owns it; every other context hands it its
  // records (utils/logging/sinks/forward.ts)
  storeLogRecords: (data: { context: ForwardingLogContext; records: LogRecord[] }) => void
  getDiagnosticsReport: () => Promise<DiagnosticsReport>
  // cache management
  clearAllTranslationRelatedCache: () => Promise<void>
  clearAiSegmentationCache: () => Promise<void>
  // Drops the cached session verdict. Granting a host permission changes no
  // cookie, so the background's cookie listener never fires — without this the
  // "signed out" entry cached while the permission was missing would outlive
  // the grant. Awaiting it before refetching keeps the two ordered.
  invalidateAuthCache: () => Promise<void>
  // PDF handoff from the browser's own PDF viewer to the website's reader or PDF
  // translation (background/pdf-reader-handoff.ts). Bytes travel as base64 chunks: Chrome
  // messages are JSON only. The PDF's tab uploads it...
  beginPdfReaderHandoff: (data: { fileName: string; size: number }) => { handoffId: string }
  appendPdfReaderHandoff: (data: { handoffId: string; base64: string }) => void
  finishPdfReaderHandoff: (data: { handoffId: string }) => void
  // ...or, for a local file, has the background read it, up to what the target takes.
  handOffLocalPdf: (data: {
    target: PdfHandoffTarget
  }) => Promise<{ ok: true; handoffId: string } | { ok: false; reason: PdfReadFailure }>
  // The website's page, in that same tab, collects it once.
  claimPdfReaderHandoff: (data: {
    handoffId: string
  }) => { ok: true; fileName: string; size: number } | { ok: false }
  readPdfReaderHandoff: (data: { handoffId: string; offset: number }) => { base64: string }
  // tts: Edge TTS, or Read Frog's own speech for a paid account that turned it on
  ttsSynthesize: (data: TTSSynthesizeRequest) => Promise<TTSSynthesizeWireResponse>
  // edge tts
  edgeTtsListVoices: () => Promise<EdgeTTSVoice[]>
  edgeTtsHealthCheck: () => Promise<EdgeTTSHealthStatus>
  // tts playback
  ttsPlaybackPrepare: () => Promise<{ ok: true }>
  ttsPlaybackStart: (data: TTSPlaybackStartRequest) => Promise<TTSPlaybackStartResponse>
  ttsPlaybackStop: (data: TTSPlaybackStopRequest) => Promise<{ ok: true }>
  // offscreen internal
  ttsOffscreenPlay: (data: TTSPlaybackStartRequest) => Promise<TTSPlaybackStartResponse>
  ttsOffscreenStop: (data: TTSPlaybackStopRequest) => Promise<{ ok: true }>
  // Chat's read_url: a fetched page's markup into text, in the offscreen
  // document, which has the DOM the background service worker lacks.
  chatParseHtml: (data: { html: string; url: string }) => ReadablePage
  // The side panel's Chat conversations, which the background keeps
  // (background/chat). A turn itself streams over a port (utils/chat/types.ts).
  chatLoad: (data: { chatId: string }) => ChatConversationSnapshot | null
  chatList: () => ChatConversationSummary[]
  chatDelete: (data: { chatId: string }) => void
  /** Every tool Chat can give its model, for the options page to set each. */
  chatTools: () => ChatToolCatalog
  /** The stop button. Answers once the turn has saved what it had written. */
  chatStop: (data: { chatId: string }) => void
}

export const { sendMessage, onMessage } = defineExtensionMessaging<ProtocolMap>()
