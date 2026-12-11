import { ExtensionExperimentStatusOutputSchema } from "@read-frog/api-contract"
import { z } from "zod"
import { storage } from "#imports"
import { createLogger } from "@/utils/logging/logger"
import { anonymousBackgroundOrpcClient } from "@/utils/orpc/anonymous-background-client"

const log = createLogger("background/extension-experiments")

/*
 * Which of the extension's experiments are running, as our API last said
 * (`extensionExperiment.status`). The extension never asks PostHog itself (its SDK keeps
 * `advanced_disable_flags`): the API reads the experiments' flags as a server and answers
 * for all of them at once.
 */

/** At most one ask an hour, whatever the answer was or whether there was one. */
export const EXPERIMENTS_ASK_INTERVAL_MS = 60 * 60 * 1000

/** How long a feature waits for the first answer it ever gets before going without. */
export const FIRST_ANSWER_WAIT_MS = 1500

/** An ask that hangs gives up here, so the next one isn't stuck behind it. */
const ASK_TIMEOUT_MS = 10_000

/** Local storage, so the hour and the answers outlast the service worker. */
const STATE_STORAGE_KEY = "local:extensionExperiments"

const stateSchema = z.object({
  /** When the API was last asked, in ms, whether or not it answered. */
  askedAt: z.number(),
  /**
   * Each experiment's last clear answer: true running, false not. An experiment the API
   * left out, or an ask that failed, keeps the answer from before.
   */
  running: z.record(z.string(), z.boolean()),
})

type ExperimentsState = z.infer<typeof stateSchema>

async function readState(): Promise<ExperimentsState | null> {
  const parsed = stateSchema.safeParse(await storage.getItem(STATE_STORAGE_KEY))
  return parsed.success ? parsed.data : null
}

function isAskDue(state: ExperimentsState | null, now: number): boolean {
  if (!state) {
    return true
  }
  // A clock set back makes the time since negative: ask rather than wait it out.
  const sinceAsked = now - state.askedAt
  return sinceAsked < 0 || sinceAsked >= EXPERIMENTS_ASK_INTERVAL_MS
}

/**
 * The API's clear answers, an experiment it left out being one it doesn't know of, or
 * throws when there is none to take. No install ID, no cookies.
 */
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

let pendingAsk: Promise<ExperimentsState | null> | null = null

/**
 * Asks the API if the last ask is an hour old, and resolves to what is stored after. Asks
 * that come in together share one request. The ask is written down before the request goes
 * out, so neither a failure nor a worker stopped halfway brings another one inside the hour.
 */
function askIfDue(now: () => number): Promise<ExperimentsState | null> {
  pendingAsk ??= (async () => {
    try {
      const state = await readState()
      if (!isAskDue(state, now())) {
        return state
      }
      const asked: ExperimentsState = { askedAt: now(), running: state?.running ?? {} }
      await storage.setItem<ExperimentsState>(STATE_STORAGE_KEY, asked)
      try {
        const answers = await askApi()
        const answered: ExperimentsState = { ...asked, running: { ...asked.running, ...answers } }
        await storage.setItem<ExperimentsState>(STATE_STORAGE_KEY, answered)
        return answered
      } catch (error) {
        log.warn("Could not read which experiments are running", { error })
        return asked
      }
    } finally {
      pendingAsk = null
    }
  })()
  return pendingAsk
}

function wait(ms: number): Promise<undefined> {
  return new Promise((resolve) => setTimeout(resolve, ms, undefined))
}

/**
 * Whether `experiment` runs: the API's last clear answer, or undefined when there has never
 * been one. Asks the API when the last ask is an hour old. With an answer from before, that
 * answer is used now and the new one serves the next call; with none, the first answer is
 * waited for up to FIRST_ANSWER_WAIT_MS. Only called on a feature's way to use an
 * experiment, never when the service worker starts.
 */
export async function isExtensionExperimentRunning(
  experiment: string,
  now: () => number = Date.now,
): Promise<boolean | undefined> {
  const state = await readState()
  const known = state?.running[experiment]
  if (!isAskDue(state, now())) {
    return known
  }

  const asking = askIfDue(now).catch((error: unknown) => {
    log.warn("Could not ask which experiments are running", { error })
    return null
  })
  if (known !== undefined) {
    return known
  }
  return Promise.race([
    asking.then((answered) => answered?.running[experiment]),
    wait(FIRST_ANSWER_WAIT_MS),
  ])
}

/** The last clear answer for `experiment`, without asking. */
export async function readExtensionExperimentAnswer(
  experiment: string,
): Promise<boolean | undefined> {
  return (await readState())?.running[experiment]
}
