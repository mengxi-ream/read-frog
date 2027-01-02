import { langLevel } from "@read-frog/definitions"
import {
  DEFAULT_CHAT_PROVIDER_ID,
  providersConfigSchema,
  storedProviderIdListSchema,
  storedProviderIdSchema,
} from "@read-frog/providers"
import { z } from "zod"
import { TOOL_PERMISSIONS } from "@/utils/chat/permissions"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import {
  DEFAULT_INPUT_TRANSLATION_SHORTCUT_KEY,
  INPUT_TRANSLATION_HOTKEYS,
} from "@/utils/constants/input-translation"
import {
  MAX_SELECTION_OVERLAY_OPACITY,
  MIN_SELECTION_OVERLAY_OPACITY,
} from "@/utils/constants/selection"
import { MIN_SIDE_CONTENT_WIDTH } from "@/utils/constants/side"
import { DEFAULT_TRANSLATION_HUB_SHORTCUT_KEY } from "@/utils/constants/translation-hub"
import { normalizeSelectionToolbarLists } from "@/utils/selection-toolbar-order"
import { betaExperienceSchema } from "./beta-experience"
import { builtInAiConfigSchema } from "./built-in-ai"
import { connectedAppsSchema } from "./connected-apps"
import { floatingButtonSchema } from "./floating-button"
import { glossaryConfigSchema } from "./glossary"
import { languageDetectionConfigSchema } from "./language-detection"
import { storedLanguageTagSchema } from "./language-tag"
import {
  selectionToolbarBuiltInActionsSchema,
  selectionToolbarCustomActionsSchema,
  selectionToolbarPlacementSchema,
} from "./selection-toolbar"
import { shortcutSchema } from "./shortcut"
import { siteRulesConfigSchema } from "./site-rules"
import { videoSubtitlesSchema } from "./subtitles"
import { DEFAULT_THEME_MODE, themeModeSchema } from "./theme"
import { translateConfigSchema } from "./translate"
import { ttsConfigSchema } from "./tts"
// Language schema
const languageSchema = z.object({
  sourceCode: storedLanguageTagSchema.or(z.literal("auto")),
  targetCode: storedLanguageTagSchema,
  level: langLevel,
})

const selectionToolbarFeatureSchema = z.object({
  enabled: z.boolean(),
  providerId: storedProviderIdSchema,
  shortcut: shortcutSchema,
})

const selectionToolbarSpeakFeatureSchema = z.object({
  enabled: z.boolean(),
  // Missing means the default key (see getSpeakShortcut); empty means the user
  // cleared it. Optional rather than defaulted: a UI context that parses a
  // pre-v110 config and writes it back must not store the default, or the v110
  // migration could no longer tell it from a key the user chose, and would not
  // check it against the user's other shortcuts.
  shortcut: shortcutSchema.optional(),
})

// The toolbar's leftmost slot: annotates the selection with its meaning
// between the lines. A fixed place like the "more" menu's, not an item in
// `order`. `.default()` lets a config stored before v116 parse in UI contexts
// that load ahead of the background migration.
const selectionToolbarAnnotationSchema = z
  .object({
    enabled: z.boolean(),
    // Missing means the default key (see getAnnotationShortcut); empty means
    // the user cleared it. Optional rather than defaulted, for the reason
    // given on the speak feature's key.
    shortcut: shortcutSchema.optional(),
    // The key that turns annotation mode on and off (see
    // getAnnotationModeShortcut), optional for the same reason: the v119
    // migration must still tell a missing key from one the user chose.
    modeShortcut: shortcutSchema.optional(),
  })
  .default(() => ({ enabled: true }))

// Text selection toolbar schema
const selectionToolbarSchema = z
  .object({
    // Simple mode's switch: off, the toolbar, its keys and its actions are as if
    // they were not installed.
    enabled: z.boolean(),
    // Whether the toolbar opens on a selection, which its × menu and its options
    // page switch. Hidden, everything else stays: the keys, the context menu and
    // the popovers they open. On a phone, only what the phone's own answer starts
    // from (utils/control-visibility.ts). `.default()` lets a config stored before
    // v135 parse in UI contexts that load ahead of the background migration.
    visible: z.boolean().default(true),
    disabledSelectionToolbarPatterns: z.array(z.string()),
    opacity: z.number().min(MIN_SELECTION_OVERLAY_OPACITY).max(MAX_SELECTION_OVERLAY_OPACITY),
    // `.default()` lets a config stored before v128 parse in UI contexts that
    // load ahead of the background migration.
    placement: selectionToolbarPlacementSchema.default("followDirection"),
    features: z.object({
      translate: selectionToolbarFeatureSchema,
      speak: selectionToolbarSpeakFeatureSchema,
    }),
    annotation: selectionToolbarAnnotationSchema,
    builtInActions: selectionToolbarBuiltInActionsSchema,
    customActions: selectionToolbarCustomActionsSchema,
    // The order of every toolbar item (translate, speak and the actions), by
    // id. Kept in step with the items by the transform below. `.default([])`
    // lets a config stored before this field parse in UI contexts that load
    // ahead of the background migration.
    order: z.array(z.string().min(1)).default([]),
    // Ids of the items kept off the toolbar itself, in its "more" menu only.
    // Every other item is pinned. Independent of an item's enabled switch,
    // so a pin survives the item being turned off and on.
    unpinned: z.array(z.string().min(1)).default([]),
    noteSuggestion: z.object({
      enabled: z.boolean(),
      actionId: z.string().nonempty(),
      providerId: storedProviderIdSchema,
    }),
  })
  // Every parse brings `order` and `unpinned` in step with the actions there
  // are, so adding or deleting an action never has to update them itself.
  .transform((selectionToolbar) => normalizeSelectionToolbarLists(selectionToolbar))

// Difficult words: marks the words on a page the reader probably does not
// know. `.default()` lets a config stored before v132 parse in UI contexts
// that load ahead of the background migration.
const difficultWordsSchema = z
  .object({
    // Shows the ways to start marking: the popup, the floating button, the key,
    // and the button a page of readfrog.app has for it.
    enabled: z.boolean(),
    // Missing means the default key (see getDifficultWordsShortcut); empty
    // means the user cleared it. Optional rather than defaulted, for the
    // reason given on the speak feature's key.
    shortcut: shortcutSchema.optional(),
    // The action a click on a marked word runs. One that no longer exists or
    // is turned off falls back to the built-in Dictionary where it is used.
    lookupActionId: z.string().nonempty().default(BUILT_IN_DICTIONARY_ACTION_ID),
  })
  .default(() => ({ enabled: true, lookupActionId: BUILT_IN_DICTIONARY_ACTION_ID }))

// PDFs. `.default()` lets a config stored before v136 parse in UI contexts that
// load ahead of the background migration.
const pdfSchema = z
  .object({
    // Whether the browser's own PDF viewer shows the Translate | Read button,
    // which hands the PDF to the website's PDF translation or PDF reader.
    viewerButton: z.boolean(),
  })
  .default({ viewerButton: true })

// Simple mode's switch for File Translation: the popup's tile, the button over the browser's
// PDF viewer and the options page. `.default()` lets a config stored before v155 parse in UI
// contexts that load ahead of the background migration.
const fileTranslationSchema = z
  .object({
    enabled: z.boolean(),
  })
  .default({ enabled: true })

// Manga translation. `.default()` lets a config stored before v162 parse in UI contexts that
// load ahead of the background migration.
const mangaSchema = z
  .object({
    // Simple mode's switch: off, no manga button shows on any site.
    enabled: z.boolean(),
    // The sites whose manga is to be translated as it opens, without a click on the button.
    autoTranslatePatterns: z.array(z.string()),
    // The key that shows the originals while it is held, of manga pages and of pictures:
    // getOriginalShortcut says what a missing and an empty one mean. Optional rather than
    // defaulted, for the reason given on the speak feature's key.
    originalShortcut: shortcutSchema.optional(),
  })
  .default({ enabled: true, autoTranslatePatterns: [] })

// Picture translation. `.default()` lets a config stored before v163 parse in UI contexts that
// load ahead of the background migration.
const imageTranslationSchema = z
  .object({
    // Simple mode's switch: off, nothing of it shows anywhere.
    enabled: z.boolean(),
    // Whether the buttons show on the pictures of a translated page, and the sites they don't
    // show on. The other ways in stay.
    buttonsVisible: z.boolean(),
    buttonsHiddenPatterns: z.array(z.string()),
  })
  .default({ enabled: true, buttonsVisible: true, buttonsHiddenPatterns: [] })

// Cards on certain websites that say what Read Frog can do there. `.default()` lets a config
// stored before v137 parse in UI contexts that load ahead of the background migration.
const siteIntrosSchema = z
  .object({
    enabled: z.boolean(),
  })
  .default({ enabled: true })

// side content schema
const sideContentSchema = z.object({
  width: z.number().min(MIN_SIDE_CONTENT_WIDTH),
})

// Translation Hub schema. `.default()` mirrors `uiLanguageSchema`: a config
// stored before this field existed parses as it is in UI contexts that load
// ahead of the background migration, instead of reading as one that needs a
// repair (`parseConfig`), which its next write keeps in the backups.
const translationHubSchema = z
  .object({
    // Simple mode's translation hub switch (src/utils/features.ts).
    enabled: z.boolean().default(true),
    shortcut: shortcutSchema,
    selectedProviderIds: storedProviderIdListSchema.nullable().default(null),
    sourceCode: storedLanguageTagSchema.or(z.literal("auto")).nullable().default(null),
    targetCode: storedLanguageTagSchema.nullable().default(null),
    // A missing ID in a pre-migration config must stay unset until v102 copies
    // the page prompt; another UI context may write this config first.
    promptId: z.string().min(1).nullable().default(null),
    // The hub's own 猜你想存 switch, apart from the selection popover's. `.default()` lets a
    // config stored before v156 parse until the migration runs.
    noteSuggestion: z.boolean().default(false),
  })
  .default({
    enabled: true,
    shortcut: DEFAULT_TRANSLATION_HUB_SHORTCUT_KEY,
    selectedProviderIds: null,
    sourceCode: null,
    targetCode: null,
    promptId: null,
    noteSuggestion: false,
  })

// context menu schema
const contextMenuSchema = z.object({
  enabled: z.boolean(),
})

// Simple mode's switch for the custom AI actions people trigger: the selection
// toolbar's action buttons, the context menu's action items and the action
// shortcuts (src/utils/features.ts). The actions themselves live in
// `selectionToolbar.customActions`. `.default()` lets pre-v130 config parse in
// UI contexts that load before the migration.
const customActionsSchema = z
  .object({
    enabled: z.boolean(),
  })
  .default({ enabled: true })

// input translation language selector: 'sourceCode', 'targetCode', or fixed language code
const inputTranslationLangSchema = z.union([
  z.literal("sourceCode"),
  z.literal("targetCode"),
  storedLanguageTagSchema,
])

const inputTranslationSchema = z.object({
  enabled: z.boolean(),
  providerId: storedProviderIdSchema,
  fromLang: inputTranslationLangSchema,
  toLang: inputTranslationLangSchema,
  enableCycle: z.boolean(),
  // `.default()` on `hotkey` and `shortcut`: pre-v140 config must still parse in UI
  // contexts that load before the migration.
  hotkey: z.enum(INPUT_TRANSLATION_HOTKEYS).default("tripleSpace"),
  // The combination `hotkey: "custom"` listens for
  shortcut: shortcutSchema.default(DEFAULT_INPUT_TRANSLATION_SHORTCUT_KEY),
  // How far apart the three spaces of `hotkey: "tripleSpace"` may be, in ms
  timeThreshold: z.number().min(100).max(1000),
})

// Export types for use in components
export type InputTranslationLang = z.infer<typeof inputTranslationLangSchema>

// site control schema
const siteControlSchema = z.object({
  mode: z.enum(["blacklist", "whitelist"]),
  blacklistPatterns: z.array(z.string()),
  whitelistPatterns: z.array(z.string()),
})

// Interface language for the extension UI, independent of the browser language.
// "auto" follows the browser UI language; explicit values are the supported locales.
// MUST stay in sync with SUPPORTED_UI_LOCALES in `@/utils/i18n/resources` and `src/locales/`.
// `.default("auto")` is load-bearing: a config stored before this field existed parses as it is
// in UI contexts that load ahead of the background migration, instead of reading as one that
// needs a repair (`parseConfig`), which its next write keeps in the backups.
const uiLanguageSchema = z
  .enum(["auto", "az", "en", "es", "ja", "ko", "ru", "tr", "vi", "zh-CN", "zh-TW"])
  .default("auto")
export type UiLanguage = z.infer<typeof uiLanguageSchema>

// The side panel. `.default()` lets a config stored before v144 parse in UI
// contexts that load ahead of the background migration.
const sidePanelSchema = z
  .object({
    // Simple mode's switch. `.default()` for a config stored before v155, when the
    // panel was a beta feature (`betaExperience.sidePanel`).
    enabled: z.boolean().default(true),
    // The Translate tool translates each new selection on the page.
    followSelection: z.boolean(),
    // The keys that open the panel, and open it on Translate (see getSidePanelShortcuts).
    // Missing means the default key; empty means the user cleared it. Optional rather than
    // defaulted, for the reason given on the speak feature's key.
    shortcut: shortcutSchema.optional(),
    translateShortcut: shortcutSchema.optional(),
  })
  .default({ enabled: true, followSelection: false })

// The AI Chat in the side panel. `.default()` lets a config stored before v147
// parse in UI contexts that load ahead of the background migration.
const chatSchema = z
  .object({
    // The model Chat runs on: a Built-in AI model or one of the user's own LLM providers.
    providerId: storedProviderIdSchema,
    // What the user chose for a tool, by its name: run its calls, ask first,
    // or keep it from the model. A tool not here goes by what it does
    // (utils/chat/permissions.ts). `.default()` for a config stored before v150.
    toolPermissions: z.record(z.string(), z.enum(TOOL_PERMISSIONS)).default({}),
    // Whether Chat may read web pages by their address and search the web
    // (`read_url`, `web_search`). `.default()` is load-bearing, as the object's:
    // a config stored before v151 parses ahead of the migration.
    webAccess: z.boolean().default(true),
    // Whether Chat sends images to one of the user's own models, as the user set
    // it in the provider's settings, by provider id. A provider left out is taken
    // as its model is known (src/utils/chat/image-input.ts). `.default()` for a
    // config stored before v152.
    imageInput: z.record(z.string(), z.boolean()).default({}),
  })
  .default({
    providerId: DEFAULT_CHAT_PROVIDER_ID,
    toolPermissions: {},
    webAccess: true,
    imageInput: {},
  })

// Complete config schema. Each part is checked on its own: a reference from
// one part to another (a feature's provider, an action's provider, the action
// the save suggestion runs) is checked where it is used, not here, so a
// reference that points at nothing affects that one feature, which then asks
// for a new choice. A part that fails its own check falls back to its default,
// or its record is dropped, by `parseConfig` (src/utils/config/repair.ts),
// and the rest of the config is kept as it is.
export const configSchema = z.object({
  language: languageSchema,
  providersConfig: providersConfigSchema,
  pageTranslation: translateConfigSchema,
  languageDetection: languageDetectionConfigSchema,
  tts: ttsConfigSchema,
  floatingButton: floatingButtonSchema,
  selectionToolbar: selectionToolbarSchema,
  sideContent: sideContentSchema,
  betaExperience: betaExperienceSchema,
  contextMenu: contextMenuSchema,
  customActions: customActionsSchema,
  inputTranslation: inputTranslationSchema,
  videoSubtitles: videoSubtitlesSchema,
  siteControl: siteControlSchema,
  siteRules: siteRulesConfigSchema,
  uiLanguage: uiLanguageSchema,
  // `.default()` for the same reason as `sidePanel`'s. Until v144 the theme and
  // `sidePanel.followSelection` were storage items of their own
  // (src/utils/config/moved-settings.ts).
  theme: themeModeSchema.default(DEFAULT_THEME_MODE),
  translationHub: translationHubSchema,
  glossary: glossaryConfigSchema,
  builtInAi: builtInAiConfigSchema,
  difficultWords: difficultWordsSchema,
  pdf: pdfSchema,
  fileTranslation: fileTranslationSchema,
  manga: mangaSchema,
  imageTranslation: imageTranslationSchema,
  siteIntros: siteIntrosSchema,
  sidePanel: sidePanelSchema,
  chat: chatSchema,
  connectedApps: connectedAppsSchema,
})

export type Config = z.infer<typeof configSchema>
