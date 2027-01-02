import { storedProviderIdSchema } from "@read-frog/providers"
import { z } from "zod"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { BUILT_IN_SUBTITLE_TRANSLATE_PROMPT_IDS } from "@/utils/constants/prompt"
import {
  MAX_BACKGROUND_OPACITY,
  MAX_FONT_SCALE,
  MAX_FONT_WEIGHT,
  MIN_BACKGROUND_OPACITY,
  MIN_FONT_SCALE,
  MIN_FONT_WEIGHT,
} from "@/utils/constants/subtitles"
import { shortcutSchema } from "./shortcut"
import {
  batchQueueConfigSchema,
  createCustomPromptsConfigSchema,
  MAX_CUSTOM_CSS_LENGTH,
  requestQueueConfigSchema,
} from "./translate"

export const subtitleCustomPromptsConfigSchema = createCustomPromptsConfigSchema(
  BUILT_IN_SUBTITLE_TRANSLATE_PROMPT_IDS,
)

export const subtitlesDisplayModeSchema = z.enum(["bilingual", "originalOnly", "translationOnly"])
export const subtitlesTranslationPositionSchema = z.enum(["above", "below"])
/**
 * Whether the AI cuts the captions that come without punctuation, and how long a line may be: a long
 * sentence broken at its pauses, or kept whole. Lines are short where it is off.
 */
export const subtitlesAiSegmentationSchema = z.enum(["off", "short", "whole"])
export const subtitlesFontFamilySchema = z.enum(["system", "roboto", "noto-sans", "noto-serif"])

export const subtitleTextStyleSchema = z.object({
  fontFamily: subtitlesFontFamilySchema,
  fontScale: z.number().min(MIN_FONT_SCALE).max(MAX_FONT_SCALE),
  color: z.string(),
  fontWeight: z.number().min(MIN_FONT_WEIGHT).max(MAX_FONT_WEIGHT),
})

export const subtitleContainerStyleSchema = z.object({
  backgroundOpacity: z.number().min(MIN_BACKGROUND_OPACITY).max(MAX_BACKGROUND_OPACITY),
})

export const subtitlesStyleSchema = z.object({
  displayMode: subtitlesDisplayModeSchema,
  translationPosition: subtitlesTranslationPositionSchema,
  // `.default()` is load-bearing: it lets configs stored before this field existed still parse
  // during the upgrade window, before the v146 migration runs.
  blurTranslation: z.boolean().default(false),
  /**
   * Subtitles in the lower half stay put when the player's controls show or hide, rather than
   * moving up out of their way. `.default()` is load-bearing, as for `blurTranslation`: a config
   * stored before the field existed parses before the v154 migration runs.
   */
  keepStillWhenControlsAppear: z.boolean().default(false),
  main: subtitleTextStyleSchema,
  translation: subtitleTextStyleSchema,
  container: subtitleContainerStyleSchema,
  /** Extra CSS for the subtitle lines, on top of the picked fonts and colours. `null` is off. */
  customCSS: z.string().max(MAX_CUSTOM_CSS_LENGTH, "Custom CSS cannot exceed 8KB").nullable(),
})

/** The players subtitles get translated on. */
export const subtitlesPlatformSchema = z.enum([
  "youtube",
  "xcom",
  "netflix",
  "bilibili",
  "udemy",
  "edx",
  "primevideo",
  "coursera",
])

/**
 * How subtitles run on one platform: not at all (no button in the player), from the button, or
 * on their own as each video loads.
 */
export const subtitlesPlatformModeSchema = z.enum(["off", "manual", "auto"])

// One mode per platform. `.default()` lets a config stored before a platform was added parse
// until its migration adds it.
export const subtitlesPlatformModesSchema = z.record(
  subtitlesPlatformSchema,
  subtitlesPlatformModeSchema.default("manual"),
)

export const subtitlePositionSchema = z.object({
  percent: z.number().min(0).max(100),
  anchor: z.enum(["top", "bottom"]),
})

export const videoSubtitlesSchema = z.object({
  // Simple mode's video subtitles switch (src/utils/features.ts). A config stored
  // before v126 had an `enabled` that meant the same thing; v126 folded it into
  // `platforms` and v130 adds this one. `.default()` lets pre-v130 config parse
  // until the migration runs.
  enabled: z.boolean().default(true),
  // `.prefault()` is load-bearing: a config stored before v126 has `enabled` and `autoStart`
  // instead, and still has to parse until the v126 migration turns them into this.
  platforms: subtitlesPlatformModesSchema.prefault({}),
  toggleShortcut: shortcutSchema,
  providerId: storedProviderIdSchema,
  style: subtitlesStyleSchema,
  // A config stored before v168 has a switch here. Read as that migration does, or a page that
  // loads ahead of it would take the value for a broken one and save the default over it.
  aiSegmentation: z.preprocess<
    unknown,
    typeof subtitlesAiSegmentationSchema,
    SubtitlesAiSegmentation
  >(
    (value) => (typeof value === "boolean" ? (value ? "short" : "off") : value),
    subtitlesAiSegmentationSchema,
  ),
  // `.default()` is load-bearing: it lets configs stored before this field existed still
  // parse during the upgrade window, before the v115 migration runs.
  wordLookupActionId: z.string().nonempty().default(BUILT_IN_DICTIONARY_ACTION_ID),
  // Whether resting the pointer on the subtitles pauses the video. `.default()` is
  // load-bearing for the same reason as above, until the v117 migration runs.
  pauseOnHover: z.boolean().default(false),
  requestQueueConfig: requestQueueConfigSchema,
  batchQueueConfig: batchQueueConfigSchema,
  customPromptsConfig: subtitleCustomPromptsConfigSchema,
  position: subtitlePositionSchema,
})

export type SubtitlesDisplayMode = z.infer<typeof subtitlesDisplayModeSchema>
export type SubtitlesTranslationPosition = z.infer<typeof subtitlesTranslationPositionSchema>
export type SubtitlesAiSegmentation = z.infer<typeof subtitlesAiSegmentationSchema>
export type SubtitlesFontFamily = z.infer<typeof subtitlesFontFamilySchema>
export type SubtitleTextStyle = z.infer<typeof subtitleTextStyleSchema>
export type SubtitleContainerStyle = z.infer<typeof subtitleContainerStyleSchema>
export type SubtitlesStyle = z.infer<typeof subtitlesStyleSchema>
export type SubtitlesPlatform = z.infer<typeof subtitlesPlatformSchema>
export type SubtitlesPlatformMode = z.infer<typeof subtitlesPlatformModeSchema>
export type SubtitlesPlatformModes = z.infer<typeof subtitlesPlatformModesSchema>
export type SubtitlePosition = z.infer<typeof subtitlePositionSchema>
export type VideoSubtitles = z.infer<typeof videoSubtitlesSchema>
