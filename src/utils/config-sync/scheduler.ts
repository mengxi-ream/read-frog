import type { ConfigSyncFailureKind } from "./errors"
import type { ConfigSyncState } from "./state"
import {
  CONFIG_SYNC_OPEN_MIN_INTERVAL_MS,
  CONFIG_SYNC_PLAN_RECHECK_MS,
  CONFIG_SYNC_RETRY_BASE_MS,
  CONFIG_SYNC_RETRY_MAX_MS,
} from "./constants"

// When a sync may send requests. Every decision reads the state kept in
// storage, never memory: the background is restarted all the time, and a
// restart alone must never lead to a request.

/** What asked for a sync. */
export type ConfigSyncTrigger =
  /** A change the user made is due to be pushed (5 seconds after the last one). */
  | "due"
  /** The browser started, or the extension was updated. */
  | "startup"
  /** The popup or the options page was opened. */
  | "open"
  /** The 15-minute alarm. */
  | "interval"
  /** The time a failed sync waits for came. */
  | "retry"
  /**
   * The account signed in changed; or, while stopped for being signed out, a
   * trigger of the user's own found the user signed in after all (`runOnce`).
   */
  | "signed_in"
  /** Beta turned on, or the switch turned on. */
  | "enabled"
  /** The user pressed "Sync now". */
  | "manual"

export type ConfigSyncPlan = "free" | "pro" | "ultra"

/** What the device knows of the four conditions, besides the switch kept in the state. */
export interface ConfigSyncGate {
  /** `betaExperience.cloudSync`: during the beta, sync runs only with it on. */
  betaEnabled: boolean
  /**
   * The plan, when someone just read it: a page (the popup, the options page),
   * or the background itself. Only a paid plan is used, to end a stop for the
   * plan. A free one starts nothing: a page's may be the one it read before
   * the user paid, kept in its cache, and would keep sync stopped until
   * something put it right. A free account stops at the server's refusal,
   * or, signed in on a device bound to another account, at the plan the
   * service reads before switching to it (`refuseSwitch`).
   */
  plan?: ConfigSyncPlan | null
}

export type ConfigSyncSkipReason =
  | "beta_off"
  | "switched_off"
  | "free_plan"
  | "stopped"
  | "rate_limited"
  | "waiting_retry"
  | "recent"

export type ConfigSyncDecision = { run: true } | { run: false; reason: ConfigSyncSkipReason }

/** How long a sync waits after `failures` failures in a row: 1, 2, 4, 8… minutes, at most an hour. */
export function retryDelay(failures: number): number {
  return Math.min(
    CONFIG_SYNC_RETRY_BASE_MS * 2 ** Math.max(0, failures - 1),
    CONFIG_SYNC_RETRY_MAX_MS,
  )
}

/** Whether `plan` is one that comes with cloud sync: what ends a stop for the plan. */
export function isPaidConfigSyncPlan(plan: ConfigSyncPlan | null | undefined): boolean {
  return plan === "pro" || plan === "ultra"
}

/**
 * Takes what the trigger tells about a stop: a sign-in (a change of it, or
 * the user asking for a sync while signed in after all, which the service
 * runs as one) ends a stop for being signed out; a plan read as paid ends
 * one for the plan; a new version ends one for an outdated version. Nothing
 * here starts a stop, a plan read as free included (see `ConfigSyncGate.plan`).
 */
function settleStop(
  state: ConfigSyncState,
  trigger: ConfigSyncTrigger,
  gate: ConfigSyncGate,
  clientVersion: string,
) {
  const stop = state.stop
  if (!stop) return
  switch (stop.reason) {
    case "outdated":
      if (stop.clientVersion !== clientVersion) state.stop = null
      break
    case "signed_out":
      if (trigger === "signed_in") state.stop = null
      break
    case "subscription":
      if (isPaidConfigSyncPlan(gate.plan)) {
        state.stop = null
        state.planCheckedAt = null
      }
      break
    default:
      break
  }
}

/**
 * Whether a sync goes ahead, before anything is sent. Changes the state only
 * to end a stop (see `settleStop`).
 */
export function admitSync(
  state: ConfigSyncState,
  trigger: ConfigSyncTrigger,
  gate: ConfigSyncGate,
  now: number,
  clientVersion: string,
): ConfigSyncDecision {
  if (!gate.betaEnabled) return { run: false, reason: "beta_off" }
  if (!state.enabled) return { run: false, reason: "switched_off" }
  settleStop(state, trigger, gate, clientVersion)
  if (state.stop) {
    return { run: false, reason: state.stop.reason === "subscription" ? "free_plan" : "stopped" }
  }
  if (state.rateLimitedUntil !== null && state.rateLimitedUntil > now) {
    return { run: false, reason: "rate_limited" }
  }
  switch (trigger) {
    // The user asked, one way or another: no waiting out a failure.
    case "manual":
    case "signed_in":
    case "enabled":
      return { run: true }
    case "open":
      if (state.nextRetryAt !== null && state.nextRetryAt > now) {
        return { run: false, reason: "waiting_retry" }
      }
      if (state.lastSyncAt !== null && now - state.lastSyncAt < CONFIG_SYNC_OPEN_MIN_INTERVAL_MS) {
        return { run: false, reason: "recent" }
      }
      return { run: true }
    case "due":
    case "startup":
    case "interval":
    case "retry":
    default:
      if (state.nextRetryAt !== null && state.nextRetryAt > now) {
        return { run: false, reason: "waiting_retry" }
      }
      return { run: true }
  }
}

/** Whether a sync stopped for the plan is due to look at the plan again (once a day at most). */
export function isPlanRecheckDue(state: ConfigSyncState, now: number): boolean {
  if (state.stop?.reason !== "subscription") return false
  const checkedAt = state.planCheckedAt ?? state.stop.at
  return now - checkedAt >= CONFIG_SYNC_PLAN_RECHECK_MS
}

export function recordSuccess(state: ConfigSyncState, now: number): void {
  state.lastSyncAt = now
  state.failures = 0
  state.nextRetryAt = null
  state.rateLimitedUntil = null
  state.lastError = null
  state.stop = null
  state.planCheckedAt = null
}

export function recordFailure(
  state: ConfigSyncState,
  failure: { kind: ConfigSyncFailureKind; resetAt?: number },
  now: number,
  clientVersion: string,
): void {
  state.lastError = { code: failure.kind, at: now }
  // No run goes before a pause for a rate limit ends (`admitSync`): one that
  // failed for another reason came after it, and the pause is over.
  if (failure.kind !== "rate_limited") state.rateLimitedUntil = null
  switch (failure.kind) {
    case "signed_out":
      // Waits for the sign-in to change, or for the user to ask for a sync
      // and be found signed in after all. What was known of the session is
      // stale.
      state.stop = { reason: "signed_out", at: now }
      state.session = null
      state.nextRetryAt = null
      break
    case "subscription":
      state.stop = { reason: "subscription", at: now }
      state.planCheckedAt = now
      state.nextRetryAt = null
      break
    case "outdated":
      state.stop = { reason: "outdated", at: now, clientVersion }
      state.nextRetryAt = null
      break
    case "rate_limited": {
      const until =
        failure.resetAt !== undefined && failure.resetAt > now
          ? failure.resetAt
          : now + CONFIG_SYNC_RETRY_BASE_MS
      state.rateLimitedUntil = until
      state.nextRetryAt = until
      break
    }
    case "dataset_changed":
    case "failed":
    default:
      state.failures += 1
      state.nextRetryAt = now + retryDelay(state.failures)
      break
  }
}
