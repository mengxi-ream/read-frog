import { z } from "zod"

// Every feature currently in beta. Adding a beta feature starts here (plus its
// entry in `BETA_FEATURES` and locales); graduating one removes it from both.
// `.default(false)` on each field and `.default(...)` on the object let configs
// stored before a beta feature existed (or before v142) parse in UI contexts
// that load ahead of the background migration, instead of falling back to
// DEFAULT_CONFIG and overwriting the user's settings.
export const betaExperienceSchema = z
  .object({
    sidePanel: z.boolean().default(false),
  })
  .default({
    sidePanel: false,
  })

export type BetaExperienceConfig = z.infer<typeof betaExperienceSchema>
export type BetaFeatureId = keyof BetaExperienceConfig
