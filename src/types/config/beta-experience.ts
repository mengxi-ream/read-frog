import { z } from "zod"

/**
 * A config stored before v142 has `{ enabled }`, one switch for every beta feature. Read it as
 * the v141→v142 migration does, so writing back a config read ahead of the migration (the guide
 * page does) keeps a user's opt-in, which the v155 migration reads to decide the frog's click.
 */
function readLegacyBetaExperience(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value
  const { enabled, ...rest } = value as Record<string, unknown>
  if (typeof enabled !== "boolean" || typeof rest.sidePanel === "boolean") return value
  return { ...rest, sidePanel: enabled }
}

// Every feature currently in beta. Adding a beta feature starts here (plus its
// entry in `BETA_FEATURES` and locales); graduating one removes it from both.
// `.default(false)` on each field and `.default(...)` on the object let configs
// stored before a beta feature existed (or before v142) parse as they are in UI
// contexts that load ahead of the background migration, instead of reading as
// ones that need a repair (`parseConfig`), which their next write keeps in the
// backups.
export const betaExperienceSchema = z
  .preprocess(
    readLegacyBetaExperience,
    z.object({
      // The side panel left the beta in v155 (`sidePanel.enabled`), and is no beta feature. Kept,
      // with no default, for a config read ahead of the v155 migration and written back: the
      // migration decides the frog's click by it.
      sidePanel: z.boolean().optional(),
      // Cloud sync left the beta, and is no beta feature. Kept, with no default, so a config this
      // browser writes still holds it: a browser on a build that kept sync in the beta reads one
      // without it (through Google Drive sync, or an imported file) as its Beta off, and stops
      // syncing.
      cloudSync: z.boolean().optional(),
      // Manga translation on manga sites (content-runtime/side/manga).
      manga: z.boolean().default(false),
    }),
  )
  .default({ manga: false })

export type BetaExperienceConfig = z.infer<typeof betaExperienceSchema>
export type BetaFeatureId = Exclude<keyof BetaExperienceConfig, "sidePanel" | "cloudSync">
