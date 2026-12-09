import type { HostedChatPlan } from "@/utils/chat/budget"
import { isHostedChatPlan } from "@/utils/chat/budget"
import { createLogger } from "@/utils/logging/logger"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"

const log = createLogger("background/chat/plan")

/** The background's oRPC client has no timeout of its own, and a turn does not wait on a plan that never comes. */
const PLAN_READ_TIMEOUT_MS = 3_000

/**
 * The plan a Built-in AI turn sizes its conversation for. One that cannot be
 * read, or that this build does not know, counts as Free: Free's conversation
 * is the smallest, so the turn runs on any plan, and is compacted earlier than
 * it had to be at worst.
 */
export async function readChatPlan(): Promise<HostedChatPlan> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PLAN_READ_TIMEOUT_MS)
  try {
    const { plan } = await backgroundOrpcClient.billing.status(undefined, {
      signal: controller.signal,
    })
    return isHostedChatPlan(plan) ? plan : "free"
  } catch (error) {
    log.debug("Could not read the plan for Chat", { error })
    return "free"
  } finally {
    clearTimeout(timer)
  }
}
