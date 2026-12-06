import { langLevel } from "@read-frog/definitions"
import { z } from "zod"
import {
  BUILT_IN_ACTION_IDS,
  BUILT_IN_ACTION_KEYS,
  BUILT_IN_DICTIONARY_ACTION_ID,
  isBuiltInActionId,
} from "@/utils/constants/custom-action"
import { FEATURE_KEYS, FEATURE_PROVIDER_DEFS } from "@/utils/constants/feature-providers"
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
import {
  doesProviderSupportsCapability,
  getProviderIdsForCapability,
} from "@/utils/providers/provider-registry"
import { normalizeSelectionToolbarLists } from "@/utils/selection-toolbar-order"
import { builtInAiConfigSchema } from "./built-in-ai"
import { floatingButtonSchema } from "./floating-button"
import { glossaryConfigSchema } from "./glossary"
import { languageDetectionConfigSchema } from "./language-detection"
import { storedLanguageTagSchema } from "./language-tag"
import { providersConfigSchema } from "./provider"
import { storedProviderIdListSchema, storedProviderIdSchema } from "./provider-id"
import {
  selectionToolbarBuiltInActionsSchema,
  selectionToolbarCustomActionsSchema,
  selectionToolbarPlacementSchema,
} from "./selection-toolbar"
import { shortcutSchema } from "./shortcut"
import { siteRulesConfigSchema } from "./site-rules"
import { videoSubtitlesSchema } from "./subtitles"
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
    // the popovers they open. `.default()` lets a config stored before v135 parse
    // in UI contexts that load ahead of the background migration.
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
  .superRefine((selectionToolbar, ctx) => {
    const actionId = selectionToolbar.noteSuggestion.actionId
    const actionExists =
      isBuiltInActionId(actionId) ||
      selectionToolbar.customActions.some((action) => action.id === actionId)

    if (!actionExists) {
      ctx.addIssue({
        code: "custom",
        message: `Note suggestion action "${actionId}" not found.`,
        path: ["noteSuggestion", "actionId"],
      })
    }
  })
  // Every parse brings `order` and `unpinned` in step with the actions there
  // are, so adding or deleting an action never has to update them itself.
  .transform((selectionToolbar) => normalizeSelectionToolbarLists(selectionToolbar))

// Difficult words: marks the words on a page the reader probably does not
// know. `.default()` lets a config stored before v132 parse in UI contexts
// that load ahead of the background migration.
const difficultWordsSchema = z
  .object({
    // Shows the ways to start marking: the popup, the floating button, the key.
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
    // Whether the browser's own PDF viewer shows the "Open in Read Frog" button,
    // which hands the PDF to the website's PDF reader.
    viewerButton: z.boolean(),
  })
  .default({ viewerButton: true })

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

// Translation Hub schema. `.default()` mirrors `uiLanguageSchema`: it lets a
// config stored before this field existed still parse in UI contexts that load
// ahead of the background migration, instead of falling back to DEFAULT_CONFIG
// and writing that over the user's settings.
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
  })
  .default({
    enabled: true,
    shortcut: DEFAULT_TRANSLATION_HUB_SHORTCUT_KEY,
    selectedProviderIds: null,
    sourceCode: null,
    targetCode: null,
    promptId: null,
  })

// beta experience schema
const betaExperienceSchema = z.object({
  enabled: z.boolean(),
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
// `.default("auto")` is load-bearing: it lets configs stored before this field existed still
// parse successfully, avoiding the destructive fallback-to-DEFAULT_CONFIG path in
// `writeConfigAtom` / `initializeConfig` during the upgrade window.
const uiLanguageSchema = z
  .enum(["auto", "az", "en", "es", "ja", "ko", "ru", "tr", "vi", "zh-CN", "zh-TW"])
  .default("auto")
export type UiLanguage = z.infer<typeof uiLanguageSchema>

// Complete config schema
export const configSchema = z
  .object({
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
    translationHub: translationHubSchema,
    glossary: glossaryConfigSchema,
    builtInAi: builtInAiConfigSchema,
    difficultWords: difficultWordsSchema,
    pdf: pdfSchema,
    siteIntros: siteIntrosSchema,
  })
  .superRefine((data, ctx) => {
    for (const featureKey of FEATURE_KEYS) {
      const def = FEATURE_PROVIDER_DEFS[featureKey]
      const providerId = def.getProviderId(data)

      if (
        !doesProviderSupportsCapability(featureKey, data.providersConfig, providerId, {
          requireEnable: true,
        })
      ) {
        ctx.addIssue({
          code: "invalid_value",
          values: getProviderIdsForCapability(featureKey, data.providersConfig, {
            requireEnable: true,
          }),
          message: `Invalid provider id "${providerId}".`,
          path: [...def.configPath],
        })
        continue
      }
    }

    // Validate languageDetection: when mode is "llm", providerId must be a valid enabled LLM provider
    if (data.languageDetection.mode === "llm") {
      const ldProviderId = data.languageDetection.providerId
      if (!ldProviderId) {
        ctx.addIssue({
          code: "custom",
          message: `Language detection mode is "llm" but no providerId is configured.`,
          path: ["languageDetection", "providerId"],
        })
      } else if (
        // Capability-based, like the FEATURE_KEYS loop above, rather than a
        // providersConfig lookup: Built-in AI is never a row in
        // providersConfig, so requiring one there is what used to make a
        // hosted provider fail validation and reset the whole config.
        !doesProviderSupportsCapability("languageDetection", data.providersConfig, ldProviderId, {
          requireEnable: true,
        })
      ) {
        ctx.addIssue({
          code: "invalid_value",
          values: getProviderIdsForCapability("languageDetection", data.providersConfig, {
            requireEnable: true,
          }),
          message: `Invalid provider id "${ldProviderId}".`,
          path: ["languageDetection", "providerId"],
        })
      }
    }

    const actionProviderEntries = [
      ...BUILT_IN_ACTION_IDS.map((id) => {
        const key = BUILT_IN_ACTION_KEYS[id]
        return {
          providerId: data.selectionToolbar.builtInActions[key].providerId,
          path: ["selectionToolbar", "builtInActions", key, "providerId"] as const,
        }
      }),
      ...data.selectionToolbar.customActions.map((action, index) => ({
        providerId: action.providerId,
        path: ["selectionToolbar", "customActions", index, "providerId"] as const,
      })),
    ]

    actionProviderEntries.forEach(({ providerId, path }) => {
      if (
        !doesProviderSupportsCapability("customAction", data.providersConfig, providerId, {
          requireEnable: true,
        })
      ) {
        ctx.addIssue({
          code: "invalid_value",
          values: getProviderIdsForCapability("customAction", data.providersConfig, {
            requireEnable: true,
          }),
          message: `Invalid provider id "${providerId}".`,
          path: [...path],
        })
      }
    })
  })

export type Config = z.infer<typeof configSchema>
