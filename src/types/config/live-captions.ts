import { z } from "zod"
import { LIVE_CAPTIONS_LANGUAGES } from "@/utils/live-captions/protocol"

/** The languages the first version is held to; the reader picks one, nothing detects it. */
export const liveCaptionsSourceLanguageSchema = z.enum(LIVE_CAPTIONS_LANGUAGES)

/** Apart from the video subtitles' own mode, which can also hide the translation. */
export const liveCaptionsDisplayModeSchema = z.enum(["bilingual", "translationOnly"])

// Fonts, colours and position are the video subtitles' (`videoSubtitles`). `.default()` lets a
// config stored before v162 parse in UI contexts that load ahead of the background migration.
export const liveCaptionsSchema = z
  .object({
    sourceLanguage: liveCaptionsSourceLanguageSchema,
    displayMode: liveCaptionsDisplayModeSchema,
    /** Off, a sentence is translated once, when it has ended. */
    translateWhileSpeaking: z.boolean(),
  })
  .default({ sourceLanguage: "en", displayMode: "bilingual", translateWhileSpeaking: true })

export type LiveCaptionsSourceLanguage = z.infer<typeof liveCaptionsSourceLanguageSchema>
export type LiveCaptionsDisplayMode = z.infer<typeof liveCaptionsDisplayModeSchema>
