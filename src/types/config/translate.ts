import { storedProviderIdSchema } from "@read-frog/providers"
import { z } from "zod"
import { DEFAULT_NODE_TRANSLATION_SHORTCUT_KEY, HOTKEYS } from "@/utils/constants/hotkeys"
import {
  BUILT_IN_PAGE_TRANSLATE_PROMPT_IDS,
  DEFAULT_TRANSLATE_PROMPT_ID,
} from "@/utils/constants/prompt"
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_PRELOAD_MARGIN,
  MAX_PRELOAD_THRESHOLD,
  MAX_REQUEST_TIMEOUT_MS,
  MIN_BATCH_CHARACTERS,
  MIN_BATCH_ITEMS,
  MIN_CHARACTERS_PER_NODE,
  MIN_PRELOAD_MARGIN,
  MIN_PRELOAD_THRESHOLD,
  MIN_REQUEST_TIMEOUT_MS,
  MIN_TRANSLATE_CAPACITY,
  MIN_TRANSLATE_RATE,
  MIN_WORDS_PER_NODE,
} from "@/utils/constants/translate"
import { TRANSLATION_NODE_STYLE } from "@/utils/constants/translation-node-style"
import { storedLanguageTagSchema } from "./language-tag"
import { shortcutSchema } from "./shortcut"

export const requestQueueConfigSchema = z.object({
  capacity: z.number().gte(MIN_TRANSLATE_CAPACITY),
  rate: z.number().gte(MIN_TRANSLATE_RATE),
  // Milliseconds, as the request queue takes it; the options page shows seconds,
  // so the messages do too. `.default()` lets config stored before v125 parse in
  // UI contexts that load before the migration runs.
  timeoutMs: z
    .number()
    .gte(
      MIN_REQUEST_TIMEOUT_MS,
      `Request timeout must be at least ${MIN_REQUEST_TIMEOUT_MS / 1000} seconds`,
    )
    .lte(
      MAX_REQUEST_TIMEOUT_MS,
      `Request timeout must be at most ${MAX_REQUEST_TIMEOUT_MS / 1000} seconds`,
    )
    .default(DEFAULT_REQUEST_TIMEOUT_MS),
})

export const batchQueueConfigSchema = z.object({
  maxCharactersPerBatch: z.number().gte(MIN_BATCH_CHARACTERS),
  maxItemsPerBatch: z.number().gte(MIN_BATCH_ITEMS),
})

export const TRANSLATION_MODES = ["bilingual", "translationOnly"] as const
export const translationModeSchema = z.enum(TRANSLATION_MODES)

export const pageTranslateRangeSchema = z.enum(["main", "all"])
export type PageTranslateRange = z.infer<typeof pageTranslateRangeSchema>

export const PARAGRAPH_GESTURES = ["none", "twoFingerTap", "doubleTap"] as const
export type ParagraphGesture = (typeof PARAGRAPH_GESTURES)[number]
export const PAGE_GESTURES = ["none", "fourFingerTap"] as const
export type PageGesture = (typeof PAGE_GESTURES)[number]

export const preloadConfigSchema = z.object({
  margin: z.number().min(MIN_PRELOAD_MARGIN).max(MAX_PRELOAD_MARGIN),
  threshold: z.number().min(MIN_PRELOAD_THRESHOLD).max(MAX_PRELOAD_THRESHOLD),
})
export type PreloadConfig = z.infer<typeof preloadConfigSchema>

// Translation node style preset (excluding 'custom' - controlled by isCustom flag)
export const translationNodeStylePresetSchema = z.enum(TRANSLATION_NODE_STYLE)
export type TranslationNodeStylePreset = z.infer<typeof translationNodeStylePresetSchema>

export const MAX_CUSTOM_CSS_LENGTH = 8192

// Translation node style configuration
export const translationNodeStyleConfigSchema = z.object({
  preset: translationNodeStylePresetSchema,
  isCustom: z.boolean(),
  customCSS: z.string().max(MAX_CUSTOM_CSS_LENGTH, "Custom CSS cannot exceed 8KB").nullable(),
})

export type TranslationNodeStyleConfig = z.infer<typeof translationNodeStyleConfigSchema>

export const translatePromptObjSchema = z.object({
  name: z.string(),
  id: z.string(),
  systemPrompt: z.string(),
  prompt: z.string(),
})
export type TranslatePromptObj = z.infer<typeof translatePromptObjSchema>

const storedPromptIdSchema = z.preprocess(
  (promptId) => (promptId === null ? DEFAULT_TRANSLATE_PROMPT_ID : promptId),
  z.string(),
)

function normalizeLegacyReservedPromptIds(value: unknown, builtInPromptIds: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value

  const promptConfig = value as Record<string, unknown>
  if (!Array.isArray(promptConfig.patterns)) return value

  const reservedIds = new Set(builtInPromptIds)
  const usedIds = new Set(builtInPromptIds)
  for (const pattern of promptConfig.patterns) {
    if (
      pattern &&
      typeof pattern === "object" &&
      !Array.isArray(pattern) &&
      typeof (pattern as Record<string, unknown>).id === "string" &&
      !reservedIds.has((pattern as Record<string, unknown>).id as string)
    ) {
      usedIds.add((pattern as Record<string, unknown>).id as string)
    }
  }

  let selectedCustomId: string | undefined
  let changed = false
  const patterns = promptConfig.patterns.map((pattern) => {
    if (!pattern || typeof pattern !== "object" || Array.isArray(pattern)) return pattern

    const id = (pattern as Record<string, unknown>).id
    if (typeof id !== "string" || !reservedIds.has(id)) return pattern

    const baseId = `${id}-custom`
    let renamedId = baseId
    let suffix = 2
    while (usedIds.has(renamedId)) {
      renamedId = `${baseId}-${suffix}`
      suffix += 1
    }
    usedIds.add(renamedId)
    changed = true

    // Before v092, a selected reserved-looking id could only identify the
    // custom prompt. Preserve the first match, exactly like the migration.
    if (selectedCustomId === undefined && promptConfig.promptId === id) {
      selectedCustomId = renamedId
    }

    return { ...pattern, id: renamedId }
  })

  if (!changed) return value
  return {
    ...promptConfig,
    promptId: selectedCustomId ?? promptConfig.promptId,
    patterns,
  }
}

export function createCustomPromptsConfigSchema(builtInPromptIds: readonly string[]) {
  const builtInPromptIdSet = new Set(builtInPromptIds)

  const normalizedPromptConfigSchema = z
    .object({
      // `null` was the persisted default through v091. Keep accepting it at
      // read boundaries so an options page opened before the background
      // migration reads it as the default prompt, as the migration does, not
      // as a config that needs a repair (`parseConfig`), which its next write
      // would keep in the backups.
      promptId: storedPromptIdSchema,
      patterns: z.array(translatePromptObjSchema),
    })
    .superRefine((data, ctx) => {
      data.patterns.forEach((pattern, index) => {
        if (builtInPromptIdSet.has(pattern.id)) {
          ctx.addIssue({
            code: "custom",
            message: `Custom prompt id "${pattern.id}" is reserved for a built-in prompt`,
            path: ["patterns", index, "id"],
          })
        }
      })

      const customPromptIds = data.patterns.map((pattern) => pattern.id)
      if (!builtInPromptIdSet.has(data.promptId) && !customPromptIds.includes(data.promptId)) {
        ctx.addIssue({
          code: "custom",
          message: `promptId "${data.promptId}" must match a built-in or custom prompt id`,
          path: ["promptId"],
        })
      }
    })

  return z.preprocess(
    (value) => normalizeLegacyReservedPromptIds(value, builtInPromptIds),
    normalizedPromptConfigSchema,
  )
}

export const pageCustomPromptsConfigSchema = createCustomPromptsConfigSchema(
  BUILT_IN_PAGE_TRANSLATE_PROMPT_IDS,
)

// Backwards-compatible export for the shared prompt configurator. Page
// translation is the only surface with more than one built-in prompt.
export const customPromptsConfigSchema = pageCustomPromptsConfigSchema

export const translateConfigSchema = z.object({
  // Simple mode's page translation switch (src/utils/features.ts). `.default()` for
  // the same reason as `node.forceRetranslation`: pre-v130 config must still parse
  // in UI contexts that load before the migration.
  enabled: z.boolean().default(true),
  providerId: storedProviderIdSchema,
  mode: translationModeSchema,
  modeShortcut: shortcutSchema,
  node: z.object({
    enabled: z.boolean(),
    hotkey: z.enum(HOTKEYS),
    // The combination `hotkey: "custom"` listens for. `.default()` for the same
    // reason as `forceRetranslation`: pre-v112 config must still parse in UI
    // contexts that load before the migration.
    shortcut: shortcutSchema.default(DEFAULT_NODE_TRANSLATION_SHORTCUT_KEY),
    // Keep the migration as the durable upgrade path, but also accept pre-v090
    // config in UI contexts that can load before the background migration runs.
    // Otherwise such a config reads as one that needs a repair (`parseConfig`),
    // which its next write keeps in the backups.
    forceRetranslation: z.boolean().default(false),
  }),
  // What a phone or a tablet translates with. Computers neither read nor show it, and it has
  // nothing to do with `node`, which syncs too: a gesture picked there would take a computer's
  // hotkey away. `.default()`: pre-v163 config must still parse before the migration.
  gestures: z
    .object({
      paragraph: z.enum(PARAGRAPH_GESTURES),
      page: z.enum(PAGE_GESTURES),
    })
    .default({ paragraph: "twoFingerTap", page: "fourFingerTap" }),
  page: z.object({
    range: pageTranslateRangeSchema,
    // Whether the browser tab title is translated along with the page. Only
    // decides what the tab shows: prompts and cache keys always use the page's
    // own title, so switching it never invalidates cached translations.
    // `.default()` for the same reason as `node.forceRetranslation`: pre-v109
    // config must still parse in UI contexts that load before the migration.
    translateTitle: z.boolean().default(true),
    autoTranslatePatterns: z.array(z.string()),
    neverAutoTranslatePatterns: z.array(z.string()),
    autoTranslateLanguages: z.array(storedLanguageTagSchema),
    shortcut: shortcutSchema,
    preload: preloadConfigSchema,
    minCharactersPerNode: z.number().min(MIN_CHARACTERS_PER_NODE),
    minWordsPerNode: z.number().min(MIN_WORDS_PER_NODE),
    enableTargetLanguageSkip: z.boolean(),
    skipLanguages: z.array(storedLanguageTagSchema),
  }),
  enableAIContentAware: z.boolean(),
  customPromptsConfig: customPromptsConfigSchema,
  requestQueueConfig: requestQueueConfigSchema,
  batchQueueConfig: batchQueueConfigSchema,
  translationNodeStyle: translationNodeStyleConfigSchema,
})

export type RequestQueueConfig = z.infer<typeof requestQueueConfigSchema>
export type BatchQueueConfig = z.infer<typeof batchQueueConfigSchema>

// How the source text sent to a translation provider should be interpreted:
// "plain" for plain text (the default), "html" for markup-bearing strings such
// as the outerHTML fragments produced by translationOnly page mode.
export type TranslationTextFormat = "plain" | "html"
export type TranslateConfig = z.infer<typeof translateConfigSchema>
export type TranslationMode = z.infer<typeof translationModeSchema>
