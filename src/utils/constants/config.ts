import type { Config } from "@/types/config/config"
import type { FloatingButtonSide } from "@/types/config/floating-button"
import type {
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionOutputField,
} from "@/types/config/selection-toolbar"
import type { PageTranslateRange } from "@/types/config/translate"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import {
  DEFAULT_CHAT_PROVIDER_ID,
  DEFAULT_PROVIDER_CONFIG,
  DEFAULT_PROVIDER_CONFIG_LIST,
  getBuiltInAiProviderId,
  MICROSOFT_TRANSLATE_PROVIDER_ID,
} from "@read-frog/providers"
import { DEFAULT_ANKI_CONNECT_URL } from "@/types/config/connected-apps"
import { FLOATING_BUTTON_TOOL_IDS } from "@/types/config/floating-button"
import {
  buildDictionaryActionLayout,
  buildImproveWritingActionLayout,
  buildSentenceAnalysisActionLayout,
} from "@/utils/layout-host/slots"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID } from "@/utils/providers/provider-registry"
import {
  BUILT_IN_ACTION_DEFAULT_SHORTCUTS,
  BUILT_IN_ACTION_IDS,
  BUILT_IN_DICTIONARY_ACTION_ID,
  BUILT_IN_IMPROVE_WRITING_ACTION_ID,
  BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
  BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID,
} from "./custom-action"
import {
  buildSentenceAnalysisWordsActionLayout,
  createDictionaryDefinition,
  createImproveWritingDefinition,
  createSentenceAnalysisDefinition,
  createSentenceAnalysisWordsDefinition,
} from "./custom-action-templates"
import { DEFAULT_DIFFICULT_WORDS_SHORTCUT_KEY } from "./difficult-words"
import { DEFAULT_GLOSSARY_CONFIG } from "./glossary"
import { DEFAULT_NODE_TRANSLATION_SHORTCUT_KEY } from "./hotkeys"
import { DEFAULT_INPUT_TRANSLATION_SHORTCUT_KEY } from "./input-translation"
import { DEFAULT_ORIGINAL_SHORTCUT_KEY } from "./manga"
import {
  DEFAULT_SUBTITLE_TRANSLATE_PROMPTS_CONFIG,
  DEFAULT_TRANSLATE_PROMPTS_CONFIG,
} from "./prompt"
import { buildDefaultProviderConfigList } from "./providers"
import {
  DEFAULT_ANNOTATION_MODE_SHORTCUT_KEY,
  DEFAULT_SELECTION_ANNOTATION_SHORTCUT_KEY,
  DEFAULT_SELECTION_OVERLAY_OPACITY,
  DEFAULT_SELECTION_SPEAK_SHORTCUT_KEY,
  SELECTION_TOOLBAR_FEATURE_IDS,
} from "./selection"
import { DEFAULT_SIDE_CONTENT_WIDTH } from "./side"
import { DEFAULT_SIDE_PANEL_SHORTCUT_KEYS } from "./side-panel-shortcuts"
import {
  DEFAULT_BACKGROUND_OPACITY,
  DEFAULT_DISPLAY_MODE,
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SCALE,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_SUBTITLE_COLOR,
  DEFAULT_SUBTITLE_POSITION,
  DEFAULT_SUBTITLES_TOGGLE_SHORTCUT_KEY,
  DEFAULT_TRANSLATION_POSITION,
} from "./subtitles"
import {
  DEFAULT_AUTO_TRANSLATE_SHORTCUT_KEY,
  DEFAULT_BATCH_CONFIG,
  DEFAULT_MIN_CHARACTERS_PER_NODE,
  DEFAULT_MIN_WORDS_PER_NODE,
  DEFAULT_PRELOAD_MARGIN,
  DEFAULT_PRELOAD_THRESHOLD,
  DEFAULT_REQUEST_CAPACITY,
  DEFAULT_REQUEST_RATE,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_SELECTION_TRANSLATION_SHORTCUT_KEY,
  DEFAULT_TRANSLATION_MODE_SHORTCUT_KEY,
} from "./translate"
import { DEFAULT_TRANSLATION_HUB_SHORTCUT_KEY } from "./translation-hub"
import { TRANSLATION_NODE_STYLE_ON_INSTALLED } from "./translation-node-style"
import { DEFAULT_TTS_CONFIG } from "./tts"

export { CONFIG_STORAGE_KEY } from "./config-storage-key"
export const LAST_SYNCED_CONFIG_STORAGE_KEY = "lastSyncedConfig"
export const GOOGLE_DRIVE_TOKEN_STORAGE_KEY = "__googleDriveToken"

export const DEFAULT_DETECTED_CODE = "en" as const
export const CONFIG_SCHEMA_VERSION = 168

export const DEFAULT_FLOATING_BUTTON_POSITION = 0.66
export const DEFAULT_FLOATING_BUTTON_SIDE: FloatingButtonSide = "right"

type OutputSchema = SelectionToolbarCustomActionOutputField[]

// A built-in action's card, rebuilt only when its fields' ids or names change:
// it is resolved on every read of the action. Cards place fields by id and
// hold no words of their own (the sentence analysis card's come from ctx); the
// word list alone names its field, so nothing else about the language goes
// into one.
function memoizeBuiltInLayout(build: (outputSchema: OutputSchema) => string | null) {
  let memo: { key: string; layout: string } | null = null
  return (outputSchema: OutputSchema): string => {
    const key = JSON.stringify(outputSchema.map((field) => [field.id, field.name]))
    if (memo?.key !== key) memo = { key, layout: build(outputSchema) ?? DEFAULT_LAYOUT }
    return memo.layout
  }
}

const getBuiltInDictionaryLayout = memoizeBuiltInLayout(buildDictionaryActionLayout)
const getBuiltInSentenceAnalysisLayout = memoizeBuiltInLayout(buildSentenceAnalysisActionLayout)
const getBuiltInSentenceAnalysisWordsLayout = memoizeBuiltInLayout(
  buildSentenceAnalysisWordsActionLayout,
)
const getBuiltInImproveWritingLayout = memoizeBuiltInLayout(buildImproveWritingActionLayout)

/**
 * Build the code-owned Dictionary action definition in the current UI locale.
 * Only the reader's settings for it are persisted
 * (`selectionToolbarBuiltInActionStateSchema`); callers merge those mutable
 * fields onto this definition at read time. The layout is generated here too
 * (never persisted), so it always follows the current locale's field names.
 */
export function createDefaultDictionaryAction(): SelectionToolbarCustomAction {
  const action = createDictionaryDefinition(DEFAULT_BUILT_IN_AI_PROVIDER_ID)
  const outputSchema = action.outputSchema.map((field) => ({
    ...field,
    id: field.id.startsWith("dictionary-")
      ? `default-${field.id}`
      : `default-dictionary-${field.id}`,
  }))
  return {
    ...action,
    id: BUILT_IN_DICTIONARY_ACTION_ID,
    outputSchema,
    // Built for the renamed ids: the card's tail matches the fields it has
    // already placed by id, so the preset's card (keyed on `dictionary-*`)
    // would list every slot field a second time.
    layout: getBuiltInDictionaryLayout(outputSchema),
  }
}

/**
 * The code-owned Sentence Analysis action, built like the Dictionary: from its
 * preset, with `default-` field ids, in the current UI locale, and only the
 * reader's settings for it persisted.
 */
export function createDefaultSentenceAnalysisAction(): SelectionToolbarCustomAction {
  const action = createSentenceAnalysisDefinition(DEFAULT_BUILT_IN_AI_PROVIDER_ID)
  const outputSchema = action.outputSchema.map((field) => ({
    ...field,
    id: `default-${field.id}`,
  }))
  return {
    ...action,
    id: BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
    outputSchema,
    layout: getBuiltInSentenceAnalysisLayout(outputSchema),
  }
}

/**
 * The code-owned Sentence Analysis (with Vocabulary), built like Sentence
 * Analysis, from the preset its template offers. It starts turned off
 * (`isBuiltInActionOnByDefault`).
 */
export function createDefaultSentenceAnalysisWordsAction(): SelectionToolbarCustomAction {
  const action = createSentenceAnalysisWordsDefinition(DEFAULT_BUILT_IN_AI_PROVIDER_ID)
  const outputSchema = action.outputSchema.map((field) => ({
    ...field,
    id: `default-${field.id}`,
  }))
  return {
    ...action,
    id: BUILT_IN_SENTENCE_ANALYSIS_WORDS_ACTION_ID,
    enabled: false,
    outputSchema,
    layout: getBuiltInSentenceAnalysisWordsLayout(outputSchema),
  }
}

/**
 * The code-owned Improve Writing action, built like Sentence Analysis. Unlike
 * the other built-in actions it starts off the toolbar itself (see
 * `selectionToolbar.unpinned`): it waits in the toolbar's "more" menu. A
 * config without its state reads it as off, as the schema does.
 */
export function createDefaultImproveWritingAction(): SelectionToolbarCustomAction {
  const action = createImproveWritingDefinition(DEFAULT_BUILT_IN_AI_PROVIDER_ID)
  const outputSchema = action.outputSchema.map((field) => ({
    ...field,
    id: `default-${field.id}`,
  }))
  return {
    ...action,
    id: BUILT_IN_IMPROVE_WRITING_ACTION_ID,
    enabled: false,
    outputSchema,
    layout: getBuiltInImproveWritingLayout(outputSchema),
  }
}

export const DEFAULT_CONFIG: Config = {
  language: {
    sourceCode: "auto",
    targetCode: "zh-Hans",
    level: "intermediate",
  },
  providersConfig: DEFAULT_PROVIDER_CONFIG_LIST,
  pageTranslation: {
    enabled: true,
    providerId: MICROSOFT_TRANSLATE_PROVIDER_ID,
    mode: "bilingual",
    modeShortcut: DEFAULT_TRANSLATION_MODE_SHORTCUT_KEY,
    node: {
      enabled: false,
      hotkey: "control",
      shortcut: DEFAULT_NODE_TRANSLATION_SHORTCUT_KEY,
      forceRetranslation: false,
    },
    gestures: {
      paragraph: "twoFingerTap",
      page: "fourFingerTap",
    },
    page: {
      range: "all",
      translateTitle: true,
      autoTranslatePatterns: ["*.news.ycombinator.com"],
      neverAutoTranslatePatterns: [],
      autoTranslateLanguages: [],
      shortcut: DEFAULT_AUTO_TRANSLATE_SHORTCUT_KEY,
      preload: {
        margin: DEFAULT_PRELOAD_MARGIN,
        threshold: DEFAULT_PRELOAD_THRESHOLD,
      },
      minCharactersPerNode: DEFAULT_MIN_CHARACTERS_PER_NODE,
      minWordsPerNode: DEFAULT_MIN_WORDS_PER_NODE,
      enableTargetLanguageSkip: true,
      skipLanguages: [],
    },
    enableAIContentAware: false,
    customPromptsConfig: DEFAULT_TRANSLATE_PROMPTS_CONFIG,
    requestQueueConfig: {
      capacity: DEFAULT_REQUEST_CAPACITY,
      rate: DEFAULT_REQUEST_RATE,
      timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    },
    batchQueueConfig: {
      maxCharactersPerBatch: DEFAULT_BATCH_CONFIG.maxCharactersPerBatch,
      maxItemsPerBatch: DEFAULT_BATCH_CONFIG.maxItemsPerBatch,
    },
    translationNodeStyle: {
      preset: TRANSLATION_NODE_STYLE_ON_INSTALLED,
      isCustom: false,
      customCSS: null,
    },
  },
  languageDetection: {
    mode: "basic",
  },
  tts: DEFAULT_TTS_CONFIG,
  floatingButton: {
    enabled: true,
    visible: true,
    position: DEFAULT_FLOATING_BUTTON_POSITION,
    side: DEFAULT_FLOATING_BUTTON_SIDE,
    disabledFloatingButtonPatterns: [],
    clickAction: "panel",
    locked: true,
    order: [...FLOATING_BUTTON_TOOL_IDS],
    unpinned: ["difficultWords", "imageTranslation"],
  },
  selectionToolbar: {
    enabled: true,
    visible: true,
    disabledSelectionToolbarPatterns: [],
    opacity: DEFAULT_SELECTION_OVERLAY_OPACITY,
    placement: "followDirection",
    features: {
      translate: {
        enabled: true,
        providerId: MICROSOFT_TRANSLATE_PROVIDER_ID,
        shortcut: DEFAULT_SELECTION_TRANSLATION_SHORTCUT_KEY,
      },
      speak: {
        enabled: true,
        shortcut: DEFAULT_SELECTION_SPEAK_SHORTCUT_KEY,
      },
    },
    annotation: {
      enabled: true,
      shortcut: DEFAULT_SELECTION_ANNOTATION_SHORTCUT_KEY,
      modeShortcut: DEFAULT_ANNOTATION_MODE_SHORTCUT_KEY,
    },
    builtInActions: {
      dictionary: {
        enabled: true,
        providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
        shortcut: BUILT_IN_ACTION_DEFAULT_SHORTCUTS[BUILT_IN_DICTIONARY_ACTION_ID],
      },
      sentenceAnalysis: {
        enabled: true,
        providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
        shortcut: BUILT_IN_ACTION_DEFAULT_SHORTCUTS[BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID],
      },
      sentenceAnalysisWords: {
        enabled: false,
        providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
      },
      improveWriting: {
        enabled: true,
        providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
        shortcut: BUILT_IN_ACTION_DEFAULT_SHORTCUTS[BUILT_IN_IMPROVE_WRITING_ACTION_ID],
      },
    },
    customActions: [],
    order: [...SELECTION_TOOLBAR_FEATURE_IDS, ...BUILT_IN_ACTION_IDS],
    unpinned: [BUILT_IN_IMPROVE_WRITING_ACTION_ID],
    noteSuggestion: {
      enabled: true,
      actionId: BUILT_IN_DICTIONARY_ACTION_ID,
      // Fresh installs start on Built-in AI instead (`buildFreshDefaultConfig`).
      providerId: DEFAULT_PROVIDER_CONFIG.openai.id,
    },
  },
  sideContent: {
    width: DEFAULT_SIDE_CONTENT_WIDTH,
  },
  betaExperience: {},
  contextMenu: {
    enabled: true,
  },
  customActions: {
    enabled: true,
  },
  inputTranslation: {
    enabled: true,
    providerId: MICROSOFT_TRANSLATE_PROVIDER_ID,
    fromLang: "targetCode",
    toLang: "sourceCode",
    enableCycle: false,
    hotkey: "tripleSpace",
    shortcut: DEFAULT_INPUT_TRANSLATION_SHORTCUT_KEY,
    timeThreshold: 300,
  },
  videoSubtitles: {
    enabled: true,
    platforms: {
      youtube: "manual",
      xcom: "manual",
      netflix: "manual",
      bilibili: "manual",
      udemy: "manual",
      edx: "manual",
      primevideo: "manual",
      coursera: "manual",
    },
    toggleShortcut: DEFAULT_SUBTITLES_TOGGLE_SHORTCUT_KEY,
    providerId: MICROSOFT_TRANSLATE_PROVIDER_ID,
    style: {
      displayMode: DEFAULT_DISPLAY_MODE,
      translationPosition: DEFAULT_TRANSLATION_POSITION,
      blurTranslation: false,
      keepStillWhenControlsAppear: false,
      main: {
        fontFamily: DEFAULT_FONT_FAMILY,
        fontScale: DEFAULT_FONT_SCALE,
        color: DEFAULT_SUBTITLE_COLOR,
        fontWeight: DEFAULT_FONT_WEIGHT,
      },
      translation: {
        fontFamily: DEFAULT_FONT_FAMILY,
        fontScale: DEFAULT_FONT_SCALE,
        color: DEFAULT_SUBTITLE_COLOR,
        fontWeight: DEFAULT_FONT_WEIGHT,
      },
      container: {
        backgroundOpacity: DEFAULT_BACKGROUND_OPACITY,
      },
      customCSS: null,
    },
    aiSegmentation: false,
    wordLookupActionId: BUILT_IN_DICTIONARY_ACTION_ID,
    pauseOnHover: false,
    requestQueueConfig: {
      capacity: DEFAULT_REQUEST_CAPACITY,
      rate: DEFAULT_REQUEST_RATE,
      timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    },
    batchQueueConfig: {
      maxCharactersPerBatch: DEFAULT_BATCH_CONFIG.maxCharactersPerBatch,
      maxItemsPerBatch: DEFAULT_BATCH_CONFIG.maxItemsPerBatch,
    },
    customPromptsConfig: DEFAULT_SUBTITLE_TRANSLATE_PROMPTS_CONFIG,
    position: DEFAULT_SUBTITLE_POSITION,
  },
  siteControl: {
    mode: "blacklist",
    blacklistPatterns: [],
    whitelistPatterns: [],
  },
  siteRules: {
    userRules: [],
    disabledBuiltInRules: [],
  },
  uiLanguage: "auto",
  theme: "system",
  translationHub: {
    enabled: true,
    shortcut: DEFAULT_TRANSLATION_HUB_SHORTCUT_KEY,
    selectedProviderIds: null,
    sourceCode: null,
    targetCode: null,
    promptId: DEFAULT_TRANSLATE_PROMPTS_CONFIG.promptId,
    noteSuggestion: false,
  },
  glossary: { ...DEFAULT_GLOSSARY_CONFIG },
  builtInAi: { models: {} },
  difficultWords: {
    enabled: true,
    shortcut: DEFAULT_DIFFICULT_WORDS_SHORTCUT_KEY,
    lookupActionId: BUILT_IN_DICTIONARY_ACTION_ID,
  },
  pdf: { viewerButton: true },
  fileTranslation: { enabled: true },
  manga: {
    enabled: true,
    autoTranslatePatterns: [],
    originalShortcut: DEFAULT_ORIGINAL_SHORTCUT_KEY,
  },
  imageTranslation: { enabled: true, buttonsVisible: true, buttonsHiddenPatterns: [] },
  siteIntros: { enabled: true },
  sidePanel: {
    enabled: true,
    followSelection: false,
    shortcut: DEFAULT_SIDE_PANEL_SHORTCUT_KEYS.panel,
    translateShortcut: DEFAULT_SIDE_PANEL_SHORTCUT_KEYS.translate,
  },
  chat: {
    providerId: DEFAULT_CHAT_PROVIDER_ID,
    toolPermissions: {},
    webAccess: true,
    imageInput: {},
  },
  connectedApps: {
    anki: { connected: false, url: DEFAULT_ANKI_CONNECT_URL },
  },
}

/**
 * A fresh install translates pages, selections, inputs and video subtitles with Built-in AI,
 * on its default model. A guest cannot run it there: the first try asks them to log in, or
 * to switch to a machine translator that needs no account. Note suggestions run on Built-in
 * AI too, since a fresh install has no API provider; for a guest they skip without a word.
 * Language detection keeps its default. Existing configs never read this: they keep the
 * providers they have.
 */
export function buildFreshDefaultConfig(): Config {
  return {
    ...DEFAULT_CONFIG,
    providersConfig: buildDefaultProviderConfigList(),
    pageTranslation: {
      ...DEFAULT_CONFIG.pageTranslation,
      providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
    },
    inputTranslation: {
      ...DEFAULT_CONFIG.inputTranslation,
      providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
    },
    videoSubtitles: {
      ...DEFAULT_CONFIG.videoSubtitles,
      providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
    },
    selectionToolbar: {
      ...DEFAULT_CONFIG.selectionToolbar,
      features: {
        ...DEFAULT_CONFIG.selectionToolbar.features,
        translate: {
          ...DEFAULT_CONFIG.selectionToolbar.features.translate,
          providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
        },
      },
      builtInActions: {
        dictionary: {
          enabled: true,
          providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
        },
        sentenceAnalysis: {
          enabled: true,
          providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
        },
        sentenceAnalysisWords: {
          enabled: false,
          providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
        },
        improveWriting: {
          enabled: true,
          providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
        },
      },
      customActions: [],
      noteSuggestion: {
        ...DEFAULT_CONFIG.selectionToolbar.noteSuggestion,
        // Claude Haiku 5.5 by choice, not as the default model: a change of
        // `DEFAULT_BUILT_IN_AI_MODEL_ID` leaves note suggestions on it.
        providerId: getBuiltInAiProviderId("claude-haiku-5-5"),
      },
    },
  }
}

export const PAGE_TRANSLATE_RANGE_ITEMS: Record<PageTranslateRange, { label: string }> = {
  main: { label: "Main" },
  all: { label: "All" },
}
