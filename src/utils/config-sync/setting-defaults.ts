import type { SyncJson } from "./format"
import {
  DEFAULT_PROVIDER_CONFIG_LIST,
  getBuiltInAiModelId,
  GOOGLE_TRANSLATE_PROVIDER_ID,
  MICROSOFT_TRANSLATE_PROVIDER_ID,
} from "@read-frog/providers"
import { dequal } from "dequal"
import { createDefaultTTSLanguageVoices } from "@/types/config/tts"

// What a device may hold of a setting though no user chose it. Sync does not
// take such a value for the user's choice, so a device nobody set up does not
// pass for one whose user chose every default. A difference nothing noted
// stays on the device and is not sent while the cloud has had no change of the
// setting (`RecordKind.unchosen`). And the value stays where a setting
// otherwise goes back to its default, as at a switch to another account
// (`RecordKind.isDefault`).

/**
 * Every value each setting has started with, by setting id, the current
 * default last: the defaults of older builds that no migration replaced in a
 * stored config, and the values migrations gave existing users.
 *
 * To change a setting's default, add the new value at the end of its list and
 * keep the others: installs made before the change still hold them. A test
 * holds the last value of each list to `DEFAULT_CONFIG`. The settings kept per
 * language or per platform, and the ones a rule below covers whatever their
 * value, are not listed one by one.
 */
export const SETTING_DEFAULTS: Readonly<Record<string, readonly SyncJson[]>> = {
  "language.sourceCode": ["auto"],
  "language.targetCode": ["zh-Hans"],
  "language.level": ["intermediate"],

  "pageTranslation.enabled": [true],
  "pageTranslation.providerId": ["microsoft-translate-default"],
  "pageTranslation.mode": ["bilingual"],
  "pageTranslation.modeShortcut": ["Alt+Shift+M"],
  "pageTranslation.node.enabled": [true, false],
  "pageTranslation.node.hotkey": ["shift", "control"],
  "pageTranslation.node.shortcut": ["Alt+Q"],
  "pageTranslation.node.forceRetranslation": [false],
  "pageTranslation.gestures.paragraph": ["twoFingerTap"],
  "pageTranslation.gestures.page": ["fourFingerTap"],
  "pageTranslation.page.range": ["main", "all"],
  "pageTranslation.page.translateTitle": [true],
  "pageTranslation.page.autoTranslatePatterns": [
    ["news.ycombinator.com"],
    ["*.news.ycombinator.com"],
  ],
  "pageTranslation.page.neverAutoTranslatePatterns": [[]],
  "pageTranslation.page.autoTranslateLanguages": [[]],
  "pageTranslation.page.shortcut": ["Alt+Q", "Alt+T", "Alt+E"],
  "pageTranslation.page.preload.margin": [1000],
  "pageTranslation.page.preload.threshold": [0],
  "pageTranslation.page.minCharactersPerNode": [0],
  "pageTranslation.page.minWordsPerNode": [0],
  "pageTranslation.page.enableTargetLanguageSkip": [true],
  "pageTranslation.page.skipLanguages": [[]],
  "pageTranslation.enableAIContentAware": [true, false],
  "pageTranslation.customPromptsConfig.promptId": ["default"],
  "pageTranslation.requestQueueConfig.capacity": [300, 500, 200, 60, 20],
  "pageTranslation.requestQueueConfig.rate": [5, 8],
  "pageTranslation.requestQueueConfig.timeoutMs": [20000],
  "pageTranslation.batchQueueConfig.maxCharactersPerBatch": [1000],
  "pageTranslation.batchQueueConfig.maxItemsPerBatch": [4],
  "pageTranslation.translationNodeStyle.preset": ["default", "textColor"],
  "pageTranslation.translationNodeStyle.isCustom": [false],
  "pageTranslation.translationNodeStyle.customCSS": [null],

  "languageDetection.mode": ["basic"],
  "languageDetection.providerId": [null],

  "tts.defaultVoice": ["en-US-GuyNeural", "en-US-DavisNeural", "en-US-AndrewMultilingualNeural"],
  "tts.rate": [0],
  "tts.pitch": [0],
  "tts.volume": [0],
  "tts.useReadFrogVoice": [false],

  "floatingButton.enabled": [true],
  "floatingButton.visible": [true],
  "floatingButton.disabledFloatingButtonPatterns": [[]],
  // "panel" was the default until 2026-02-21 and is again for installs from
  // v155 on, and on Firefox from v157; v155 moved the configs where a click
  // translated to "translate".
  "floatingButton.clickAction": ["translate", "panel"],
  "floatingButton.locked": [false, true],
  "floatingButton.order": [
    ["sidePanel", "difficultWords", "translate"],
    ["sidePanel", "difficultWords", "translate", "imageTranslation"],
  ],
  "floatingButton.unpinned": [[], ["imageTranslation"], ["difficultWords", "imageTranslation"]],

  "selectionToolbar.enabled": [true],
  "selectionToolbar.visible": [true],
  "selectionToolbar.disabledSelectionToolbarPatterns": [[]],
  "selectionToolbar.opacity": [100],
  "selectionToolbar.placement": ["followDirection"],
  "selectionToolbar.features.translate.enabled": [true],
  "selectionToolbar.features.translate.providerId": ["microsoft-translate-default"],
  "selectionToolbar.features.translate.shortcut": ["Alt+T"],
  "selectionToolbar.features.speak.enabled": [true],
  // Empty where a migration found the key taken by another shortcut, here and below.
  "selectionToolbar.features.speak.shortcut": ["", "Alt+Shift+R"],
  "selectionToolbar.annotation.enabled": [true],
  "selectionToolbar.annotation.shortcut": ["Alt+Shift+E"],
  "selectionToolbar.annotation.modeShortcut": ["", "Alt+Shift+P"],
  "selectionToolbar.order": [
    [
      "translate",
      "speak",
      "default-dictionary",
      "default-sentence-analysis",
      "default-improve-writing",
    ],
    [
      "translate",
      "speak",
      "default-dictionary",
      "default-sentence-analysis",
      "default-sentence-analysis-with-words",
      "default-improve-writing",
    ],
  ],
  // Empty for a user who had Improve Writing on before the "more" menu (v106).
  "selectionToolbar.unpinned": [[], ["default-improve-writing"]],
  "selectionToolbar.noteSuggestion.enabled": [true],
  "selectionToolbar.noteSuggestion.actionId": ["default-dictionary"],
  "selectionToolbar.noteSuggestion.providerId": ["openai-default"],

  "contextMenu.enabled": [true],
  "customActions.enabled": [true],

  "inputTranslation.enabled": [true],
  "inputTranslation.providerId": ["microsoft-translate-default"],
  "inputTranslation.fromLang": ["targetCode"],
  "inputTranslation.toLang": ["sourceCode"],
  "inputTranslation.enableCycle": [false],
  "inputTranslation.hotkey": ["tripleSpace"],
  "inputTranslation.shortcut": ["Alt+Shift+I"],
  "inputTranslation.timeThreshold": [300],

  "videoSubtitles.enabled": [true],
  "videoSubtitles.toggleShortcut": ["Alt+Shift+C", "", "Alt+C"],
  "videoSubtitles.providerId": ["microsoft-translate-default"],
  "videoSubtitles.style.displayMode": ["bilingual"],
  "videoSubtitles.style.translationPosition": ["above", "below"],
  "videoSubtitles.style.blurTranslation": [false],
  "videoSubtitles.style.keepStillWhenControlsAppear": [false],
  "videoSubtitles.style.main.fontFamily": ["system"],
  "videoSubtitles.style.main.fontScale": [100],
  "videoSubtitles.style.main.color": ["#FFFFFF"],
  "videoSubtitles.style.main.fontWeight": [400],
  "videoSubtitles.style.translation.fontFamily": ["system"],
  "videoSubtitles.style.translation.fontScale": [100],
  "videoSubtitles.style.translation.color": ["#FFFFFF"],
  "videoSubtitles.style.translation.fontWeight": [400],
  "videoSubtitles.style.container.backgroundOpacity": [75],
  "videoSubtitles.style.customCSS": [null],
  "videoSubtitles.aiSegmentation": [false],
  "videoSubtitles.wordLookupActionId": ["default-dictionary"],
  "videoSubtitles.pauseOnHover": [false],
  "videoSubtitles.requestQueueConfig.capacity": [60, 20],
  "videoSubtitles.requestQueueConfig.rate": [8],
  "videoSubtitles.requestQueueConfig.timeoutMs": [20000],
  "videoSubtitles.batchQueueConfig.maxCharactersPerBatch": [1000],
  "videoSubtitles.batchQueueConfig.maxItemsPerBatch": [4],
  "videoSubtitles.customPromptsConfig.promptId": ["default"],

  "siteControl.mode": ["blacklist"],
  "siteControl.blacklistPatterns": [[]],
  "siteControl.whitelistPatterns": [[]],
  "siteRules.disabledBuiltInRules": [[]],

  uiLanguage: ["auto"],
  theme: ["system"],

  "translationHub.enabled": [true],
  "translationHub.shortcut": ["Alt+Shift+U", "", "Alt+Shift+H"],
  "translationHub.selectedProviderIds": [null],
  "translationHub.sourceCode": [null],
  "translationHub.targetCode": [null],
  "translationHub.promptId": [null, "default"],
  "translationHub.noteSuggestion": [false],

  "glossary.enabled": [true],
  "difficultWords.enabled": [true],
  "difficultWords.shortcut": ["", "Alt+Shift+V"],
  "difficultWords.lookupActionId": ["default-dictionary"],
  "pdf.viewerButton": [true],
  "fileTranslation.enabled": [true],
  "manga.enabled": [true],
  "manga.autoTranslatePatterns": [[]],
  "manga.originalShortcut": ["", "Alt+W"],
  "imageTranslation.enabled": [true],
  "imageTranslation.buttonsVisible": [true],
  "imageTranslation.buttonsHiddenPatterns": [[]],
  "siteIntros.enabled": [true],
  "sidePanel.enabled": [true],
  "sidePanel.followSelection": [false],
  "sidePanel.shortcut": ["", "Alt+Shift+S"],
  "sidePanel.translateShortcut": ["", "Alt+Shift+L"],
  "chat.providerId": ["read-frog-ai:gpt-6-luna"],
  "chat.toolPermissions": [{}],
  "chat.webAccess": [true],
  "chat.imageInput": [{}],
  "connectedApps.anki.connected": [false],
  "connectedApps.anki.url": ["http://127.0.0.1:8765"],
  "connectedApps.anki.secretKey": [null],
}

/** One mode per platform: "off" where subtitles were off before v126, as they started. */
const PLATFORM_MODE_DEFAULTS: readonly SyncJson[] = ["off", "manual"]
const PLATFORM_PREFIX = "videoSubtitles.platforms."
const VOICE_PREFIX = "tts.languageVoices."

/**
 * The voices a language has started with: every language's default today, and
 * the ones older builds started a language with. Not kept by language: the
 * table that says which was whose changed keys twice.
 */
const STARTING_VOICES: ReadonlySet<string> = new Set([
  ...Object.values(createDefaultTTSLanguageVoices()),
  "de-DE-ConradNeural",
  "en-GB-RyanNeural",
  "en-US-DavisNeural",
  "en-US-GuyNeural",
  "es-ES-AlvaroNeural",
  "fr-FR-HenriNeural",
  "it-IT-DiegoNeural",
  "ja-JP-KeitaNeural",
  "ko-KR-InJoonNeural",
  "pt-BR-AntonioNeural",
  "zh-CN-YunxiNeural",
])

/**
 * The settings that name the provider a feature runs on. What a device starts
 * with here has changed with the builds (Microsoft, Google, then Built-in AI
 * on a fresh install, on a model that changes too), and migrations moved
 * existing users between them.
 */
export const PROVIDER_SETTINGS: ReadonlySet<string> = new Set([
  "pageTranslation.providerId",
  "inputTranslation.providerId",
  "videoSubtitles.providerId",
  "selectionToolbar.features.translate.providerId",
  "selectionToolbar.noteSuggestion.providerId",
  "languageDetection.providerId",
  "chat.providerId",
])

const STARTING_PROVIDER_IDS: ReadonlySet<string> = new Set(
  DEFAULT_PROVIDER_CONFIG_LIST.map((provider) => provider.id),
)

function isStartingProvider(id: string, providerId: string): boolean {
  if (getBuiltInAiModelId(providerId) !== null) return true
  if (providerId === GOOGLE_TRANSLATE_PROVIDER_ID || providerId === MICROSOFT_TRANSLATE_PROVIDER_ID)
    return true
  // v62 gave language detection the first AI provider of the list, whichever
  // mode it was in.
  return id === "languageDetection.providerId" && STARTING_PROVIDER_IDS.has(providerId)
}

/** Whether `value` of the setting `id` is one the device may hold though no user chose it. */
export function isUnchosenSetting(id: string, value: SyncJson | undefined): boolean {
  // The website's guide sets it from the browser's language on every install.
  if (id === "language.targetCode") return true
  if (PROVIDER_SETTINGS.has(id) && typeof value === "string" && isStartingProvider(id, value)) {
    return true
  }
  if (id.startsWith(VOICE_PREFIX)) return typeof value === "string" && STARTING_VOICES.has(value)
  if (id.startsWith(PLATFORM_PREFIX)) return PLATFORM_MODE_DEFAULTS.includes(value ?? null)
  return SETTING_DEFAULTS[id]?.some((start) => dequal(start, value)) ?? false
}
