import type { HostedChatPlan } from "@/utils/chat/budget"
import { isHostedChatPlan } from "@/utils/chat/budget"
import { createLogger } from "@/utils/logging/logger"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"

const log = createLogger("background/chat/plan")

/** The background's oRPC client has no timeout of its own, and a turn does not wait on a plan that never comes. */
const PLAN_READ_TIMEOUT_MS = 3_000

/**
 * The plan a Built-in AI turn sizes its conversation for, or null when it could
 * not be read: offline, signed out, an API that takes too long. That says
 * nothing of the plan, and is not taken for Free (`hostedChatLimits`). A plan
 * this build has no size for counts as Free, the smallest.
 */
export async function readChatPlan(): Promise<HostedChatPlan | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PLAN_READ_TIMEOUT_MS)
  try {
    const { plan } = await backgroundOrpcClient.billing.status(undefined, {
      signal: controller.signal,
    })
    return isHostedChatPlan(plan) ? plan : "free"
  } catch (error) {
    log.debug("Could not read the plan for Chat", { error })
    return null
  } finally {
    clearTimeout(timer)
  }
}
