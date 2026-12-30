import type { ExtensionExperimentsState } from "@/utils/experiments/extension-experiments"
import { ExtensionExperimentStatusOutputSchema } from "@read-frog/api-contract"
import {
  readExtensionExperiments,
  writeExtensionExperiments,
} from "@/utils/experiments/extension-experiments"
import { createLogger } from "@/utils/logging/logger"
import { anonymousBackgroundOrpcClient } from "@/utils/orpc/anonymous-background-client"

const log = createLogger("background/extension-experiments")

/** How long an answer serves before the API is asked again. */
export const EXPERIMENTS_ANSWER_LIFETIME_MS = 60 * 60 * 1000

/** How soon an ask may follow one that got no answer: the caller may be on every page. */
export const EXPERIMENTS_RETRY_AFTER_MS = 60 * 1000

/** An ask that hangs gives up here, so the next one isn't stuck behind it. */
const ASK_TIMEOUT_MS = 10_000

function isAskDue(state: ExtensionExperimentsState | null, now: number): boolean {
  if (!state) return true
  // A clock set back makes the time since negative: ask rather than wait it out.
  const sinceAsked = now - state.askedAt
  const wait = state.answered ? EXPERIMENTS_ANSWER_LIFETIME_MS : EXPERIMENTS_RETRY_AFTER_MS
  return sinceAsked < 0 || sinceAsked >= wait
}

async function askApi(): Promise<Record<string, boolean>> {
  const answer: unknown = await anonymousBackgroundOrpcClient.extensionExperiment.status(
    undefined,
    { signal: AbortSignal.timeout(ASK_TIMEOUT_MS) },
  )
  // The client takes an answer as the contract says it is; one that isn't must not be read.
  const parsed = ExtensionExperimentStatusOutputSchema.safeParse(answer)
  if (!parsed.success) {
    throw new Error("The experiments procedure answered in a shape this version doesn't read")
  }
  return parsed.data.experiments
}

async function askIfDue(now: number): Promise<void> {
  const state = await readExtensionExperiments()
  if (!isAskDue(state, now)) return

  // Written before the request goes out, so that a worker stopped halfway counts as no answer.
  const running = state?.running ?? {}
  await writeExtensionExperiments({ askedAt: now, answered: false, running })
  const answers = await askApi()
  await writeExtensionExperiments({
    askedAt: now,
    answered: true,
    running: { ...running, ...answers },
  })
}

let pendingAsk: Promise<void> | null = null

/**
 * Asks our API which experiments run, unless it answered within the hour or was asked in vain
 * within the minute, and stores the answer for whoever shows an arm. The API reads the
 * experiments' flags from PostHog as a server; the extension never asks PostHog itself.
 *
 * Call it when someone reaches what an experiment changes, never when the service worker starts:
 * that happens all day long, in every install. Calls that come in together share one request.
 * It never rejects: without an answer the last one stays.
 */
export function refreshExtensionExperiments(now = Date.now()): Promise<void> {
  pendingAsk ??= askIfDue(now)
    .catch((error: unknown) => {
      log.warn("Could not read which experiments run", { error })
    })
    .finally(() => {
      pendingAsk = null
    })
  return pendingAsk
}
