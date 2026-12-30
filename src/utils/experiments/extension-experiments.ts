import { z } from "zod"
import { storage } from "#imports"

/** The background asks our API and writes this (background/extension-experiments.ts). */
const STATE_STORAGE_KEY = "local:extensionExperiments" as const

const stateSchema = z.object({
  /** When the API was last asked, in ms, and whether it answered. */
  askedAt: z.number(),
  answered: z.boolean(),
  /**
   * Each experiment's last clear answer: true running, false not. One that the API leaves out
   * is one it doesn't know of, and keeps the answer from before.
   */
  running: z.record(z.string(), z.boolean()),
})

export type ExtensionExperimentsState = z.infer<typeof stateSchema>

export async function readExtensionExperiments(): Promise<ExtensionExperimentsState | null> {
  const parsed = stateSchema.safeParse(await storage.getItem(STATE_STORAGE_KEY))
  return parsed.success ? parsed.data : null
}

export async function writeExtensionExperiments(state: ExtensionExperimentsState): Promise<void> {
  await storage.setItem(STATE_STORAGE_KEY, state)
}

/** By the API's last clear answer. Until it has given one, no experiment runs. */
export async function isExtensionExperimentRunning(experiment: string): Promise<boolean> {
  return (await readExtensionExperiments())?.running[experiment] === true
}
