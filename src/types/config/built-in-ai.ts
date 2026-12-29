import { z } from "zod"

/**
 * What the user set for one Built-in AI model, keyed by the model's id in the
 * server's catalog.
 *
 * `reasoning` is the level picked for each use of the model: a feature
 * (`pageTranslation`, `chat`…) or an AI action, by its id. A use with none
 * goes by the level picked for it on the model this one replaced, so a replaced
 * model's levels are still in use (`getHostedAiReasoningChoice`), and then by
 * its default (`getDefaultHostedAiReasoning`). Levels are plain strings rather
 * than the contract's level enum: a level a newer server offers must not fail
 * the schema, where the repair would drop it (`parseConfig`). Requests only
 * ever send a level that this client knows and the model takes.
 *
 * Before v153 it was one level for every use; the migration and cloud sync's
 * read conversion spread it over the uses (`v152-to-v153.ts`).
 */
export const builtInAiModelSettingsSchema = z.object({
  reasoning: z.record(z.string().min(1).max(256), z.string().min(1).max(32)).optional(),
})

// `.default()` lets a config stored before v127 parse in UI contexts that load
// ahead of the background migration.
export const builtInAiConfigSchema = z
  .object({
    models: z.record(z.string().min(1).max(64), builtInAiModelSettingsSchema),
  })
  .default(() => ({ models: {} }))

export type BuiltInAiConfig = z.infer<typeof builtInAiConfigSchema>
