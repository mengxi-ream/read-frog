import type {
  AnalyticsFeature,
  BuiltInAiPromptActionEventProperties,
  BuiltInAiPromptEvent,
  BuiltInAiPromptShownEventProperties,
  DifficultWordsLevelEvent,
  FeatureProviderAnalytics,
  FeatureUsageContext,
  FeatureUsedEventProperties,
  ObservedByFeature,
  SidePanelAnalyticsEvent,
  SurfaceByFeature,
  TranslationModeChangedEvent,
} from "@/types/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import {
  ANALYTICS_BUILT_IN_AI_PROMPT_ACTION_EVENT,
  ANALYTICS_BUILT_IN_AI_PROMPT_SHOWN_EVENT,
  ANALYTICS_FEATURE_USED_EVENT,
} from "@/utils/constants/analytics"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"

const log = createLogger("analytics")

type WithTiming<T> = T extends unknown
  ? Omit<T, "latency_ms"> & { startedAt: number; finishedAt?: number }
  : never
type WithoutOutcome<T> = T extends unknown ? Omit<T, "outcome" | "finishedAt"> : never

export type FeatureUsedEventInput = WithTiming<FeatureUsedEventProperties>

/** Everything `trackFeatureUsed` needs except the outcome, which the attempt decides. */
export type FeatureAttemptInput = WithoutOutcome<FeatureUsedEventInput>

export function createFeatureUsageContext<F extends AnalyticsFeature>(
  feature: F,
  surface: SurfaceByFeature[NoInfer<F>],
  startedAt = Date.now(),
): FeatureUsageContext<F> {
  return {
    feature,
    surface,
    startedAt,
  }
}

export function getLatencyMs(startedAt: number, finishedAt = Date.now()): number {
  return Math.max(0, finishedAt - startedAt)
}

export function buildFeatureUsedEventProperties(
  input: FeatureUsedEventInput,
): FeatureUsedEventProperties {
  const { startedAt, finishedAt = Date.now(), ...properties } = input
  return {
    ...properties,
    latency_ms: getLatencyMs(startedAt, finishedAt),
  }
}

export async function trackFeatureUsed(input: FeatureUsedEventInput): Promise<void> {
  try {
    await sendMessage("trackFeatureUsedEvent", buildFeatureUsedEventProperties(input))
  } catch (error) {
    log.warn(`Failed to track ${ANALYTICS_FEATURE_USED_EVENT}`, { error })
  }
}

export async function trackFeatureAttempt<T>(
  context: FeatureAttemptInput,
  run: () => Promise<T>,
): Promise<T> {
  try {
    const result = await run()
    void trackFeatureUsed({
      ...context,
      outcome: "success",
    })
    return result
  } catch (error) {
    void trackFeatureUsed({
      ...context,
      outcome: "failure",
      failure_reason: classifyFailureReason(error),
    })
    throw error
  }
}

/** What an attempt learns while it runs; without it the attempt sends nothing. */
export type FeatureAttemptProperties<F extends AnalyticsFeature> = FeatureProviderAnalytics &
  ObservedByFeature[F]

/** One run of a feature, which sends at most one `feature_used` event however it ends. */
export interface FeatureAttempt<F extends AnalyticsFeature = AnalyticsFeature> {
  readonly surface: SurfaceByFeature[F]
  set: (properties: FeatureAttemptProperties<F>) => void
  /** Restarts the clock, for a retry whose wait should not count as latency. */
  restart: () => void
  succeed: () => void
  fail: (error: unknown) => void
  /** Keeps a failure unsent while a retry may still replace it. */
  holdFailure: (error: unknown) => void
  /** Ends an attempt that was cancelled: sends the held failure, if any, and nothing else. */
  settle: () => void
}

export function startFeatureAttempt<F extends AnalyticsFeature>(
  context: FeatureUsageContext<F>,
): FeatureAttempt<F> {
  let startedAt = context.startedAt
  let properties: FeatureAttemptProperties<F> | undefined
  let heldFailure: FeatureUsedEventInput | undefined
  let ended = false

  const build = (outcome: { outcome: "success" } | { outcome: "failure"; error: unknown }) => {
    if (!properties) return undefined
    return {
      feature: context.feature,
      surface: context.surface,
      startedAt,
      finishedAt: Date.now(),
      ...properties,
      ...(outcome.outcome === "failure"
        ? { outcome: outcome.outcome, failure_reason: classifyFailureReason(outcome.error) }
        : { outcome: outcome.outcome }),
    } as FeatureUsedEventInput
  }
  const end = (event: FeatureUsedEventInput | undefined) => {
    if (ended) return
    ended = true
    heldFailure = undefined
    if (event) void trackFeatureUsed(event)
  }

  return {
    surface: context.surface,
    set: (next) => {
      properties = next
    },
    restart: () => {
      startedAt = Date.now()
    },
    succeed: () => end(build({ outcome: "success" })),
    fail: (error) => end(build({ outcome: "failure", error })),
    holdFailure: (error) => {
      if (!ended) heldFailure = build({ outcome: "failure", error })
    },
    settle: () => end(heldFailure),
  }
}

async function trackBuiltInAiPromptEvent(event: BuiltInAiPromptEvent): Promise<void> {
  try {
    await sendMessage("trackBuiltInAiPromptEvent", event)
  } catch (error) {
    log.warn(`Failed to track ${event.event}`, { error })
  }
}

/** Once per prompt: how many people hit the wall, by feature, and how it was put to them. */
export function trackBuiltInAiPromptShown(
  properties: BuiltInAiPromptShownEventProperties,
): Promise<void> {
  return trackBuiltInAiPromptEvent({ event: ANALYTICS_BUILT_IN_AI_PROMPT_SHOWN_EVENT, properties })
}

/**
 * What they did about it: upgrade, buy a credit pack, log in, switch to machine translation,
 * or close it.
 */
export function trackBuiltInAiPromptAction(
  properties: BuiltInAiPromptActionEventProperties,
): Promise<void> {
  return trackBuiltInAiPromptEvent({ event: ANALYTICS_BUILT_IN_AI_PROMPT_ACTION_EVENT, properties })
}

/**
 * A side panel review event, sent to the background, which owns the capture. The background drops
 * a second `chat_review_summary_shown` on the same day.
 */
export async function trackSidePanelEvent(event: SidePanelAnalyticsEvent): Promise<void> {
  try {
    await sendMessage("trackSidePanelEvent", event)
  } catch (error) {
    log.warn(`Failed to track ${event.event}`, { error })
  }
}

/**
 * A difficult-words level picker event, sent to the background, which owns the capture and
 * drops a repeat of the same event for the same language on the same day, counting a
 * `not_learning` dismissal apart from the others.
 */
export async function trackDifficultWordsLevelEvent(
  event: DifficultWordsLevelEvent,
): Promise<void> {
  try {
    await sendMessage("trackDifficultWordsLevelEvent", event)
  } catch (error) {
    log.warn(`Failed to track ${event.event}`, { error })
  }
}

/**
 * A switch of page translation's mode, sent to the background, which owns the capture and drops
 * a second switch to the same mode on the same day.
 */
export async function trackTranslationModeChanged(
  properties: TranslationModeChangedEvent["properties"],
): Promise<void> {
  const event = "translation_mode_changed"
  try {
    await sendMessage("trackTranslationModeChangedEvent", { event, properties })
  } catch (error) {
    log.warn(`Failed to track ${event}`, { error })
  }
}
