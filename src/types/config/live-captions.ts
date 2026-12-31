import { z } from "zod"

/** Apart from the video subtitles' own mode, which can also hide the translation. */
export const liveCaptionsDisplayModeSchema = z.enum(["bilingual", "translationOnly"])

// Fonts, colours and position are the video subtitles' (`videoSubtitles`). `.default()` lets a
// config stored before v162 parse in UI contexts that load ahead of the background migration.
export const liveCaptionsSchema = z
  .object({
    displayMode: liveCaptionsDisplayModeSchema,
    /** Off, a sentence is translated once, when it has ended. */
    translateWhileSpeaking: z.boolean(),
  })
  .default({ displayMode: "bilingual", translateWhileSpeaking: true })

export type LiveCaptionsDisplayMode = z.infer<typeof liveCaptionsDisplayModeSchema>
