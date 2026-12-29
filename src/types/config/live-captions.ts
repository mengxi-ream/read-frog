import { z } from "zod"

/** The languages the first version is held to; the reader picks one, nothing detects it. */
export const liveCaptionsSourceLanguageSchema = z.enum(["en", "ja", "zh"])

/** Apart from the video subtitles' own mode, which can also hide the translation. */
export const liveCaptionsDisplayModeSchema = z.enum(["bilingual", "translationOnly"])

// Fonts, colours and position are the video subtitles' (`videoSubtitles`). `.default()` lets a
// config stored before v162 parse in UI contexts that load ahead of the background migration.
export const liveCaptionsSchema = z
  .object({
    sourceLanguage: liveCaptionsSourceLanguageSchema,
    displayMode: liveCaptionsDisplayModeSchema,
  })
  .default({ sourceLanguage: "en", displayMode: "bilingual" })

export type LiveCaptionsSourceLanguage = z.infer<typeof liveCaptionsSourceLanguageSchema>
export type LiveCaptionsDisplayMode = z.infer<typeof liveCaptionsDisplayModeSchema>
