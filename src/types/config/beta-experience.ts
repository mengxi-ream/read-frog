import { z } from "zod"

// Every feature currently in beta. Adding a beta feature starts here (plus its
// entry in `BETA_FEATURES` and locales); graduating one removes it from both.
// `.default(false)` on each field and `.default(...)` on the object let configs
// stored before a beta feature existed (or before v142) parse as they are in UI
// contexts that load ahead of the background migration, instead of reading as
// ones that need a repair (`parseConfig`), which their next write keeps in the
// backups. The side panel graduated in v154 and is `sidePanel.enabled` now.
export const betaExperienceSchema = z
  .object({
    cloudSync: z.boolean().default(false),
    toolkit: z.boolean().default(false),
  })
  .default({
    cloudSync: false,
    toolkit: false,
  })

export type BetaExperienceConfig = z.infer<typeof betaExperienceSchema>
export type BetaFeatureId = keyof BetaExperienceConfig
