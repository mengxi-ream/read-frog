import { createLogger } from "@/utils/logging/logger"
import { orpcClient } from "@/utils/orpc/client"

const log = createLogger("hosted-ai/upgrade-plan")

/** A plan with a bigger one above it. */
export type BuiltInAiUpgradePlan = "free" | "pro"

export interface BuiltInAiUpgradePlanRead {
  plan: BuiltInAiUpgradePlan
  /**
   * False when the plan couldn't be read and `plan` is the Free it counts as: the prompt
   * still offers the upgrade, but nothing that must be sure of Free, such as the
   * quota-wall experiment, takes the account.
   */
  known: boolean
}

/**
 * Long enough that a page of paragraphs refused one after another asks once, short
 * enough that someone who just upgraded is not told about a plan they left.
 */
const PLAN_TTL_MS = 60_000

let cachedPlan: { read: BuiltInAiUpgradePlanRead | null; readAt: number } | null = null
let inflightPlan: Promise<BuiltInAiUpgradePlanRead | null> | null = null

/**
 * The plan of an account whose pool is spent, for the upgrade it is offered, or null when
 * it is on Ultra: nothing sits above Ultra, so it is offered no upgrade, only an AI credit
 * pack when it may buy one. A plan that can't be read counts as Free, since nearly everyone
 * who runs dry is on Free, and says so with `known: false`.
 *
 * Kept for a minute and shared by everyone in this frame who asks meanwhile: a refusal
 * can arrive once per paragraph or cue batch, and each would otherwise read it again.
 */
export function getBuiltInAiUpgradePlan(): Promise<BuiltInAiUpgradePlanRead | null> {
  if (cachedPlan && Date.now() - cachedPlan.readAt < PLAN_TTL_MS) {
    return Promise.resolve(cachedPlan.read)
  }

  inflightPlan ??= (async () => {
    let read: BuiltInAiUpgradePlanRead | null
    try {
      const status = await orpcClient.billing.status()
      read = status.plan === "ultra" ? null : { plan: status.plan, known: true }
    } catch (error) {
      log.warn("Could not read the plan for the upgrade prompt", { error })
      read = { plan: "free", known: false }
    }
    cachedPlan = { read, readAt: Date.now() }
    inflightPlan = null
    return read
  })()
  return inflightPlan
}

/** Tests only: forget the plan read so far. */
export function resetBuiltInAiUpgradePlanCache(): void {
  cachedPlan = null
  inflightPlan = null
}
