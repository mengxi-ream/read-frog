import { beforeEach, describe, expect, it, vi } from "vitest"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { captureLogs } from "@/utils/logging/testing"

const { sendMessageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/message", () => ({
  sendMessage: sendMessageMock,
}))

const {
  buildFeatureUsedEventProperties,
  createFeatureUsageContext,
  getLatencyMs,
  startFeatureAttempt,
  trackFeatureAttempt,
  trackFeatureUsed,
} = await import("@/utils/analytics")

describe("analytics helpers", () => {
  beforeEach(() => {
    sendMessageMock.mockReset()
  })

  it("derives latency in milliseconds and clamps negative durations", () => {
    expect(getLatencyMs(0, 999)).toBe(999)
    expect(getLatencyMs(0, 1_500)).toBe(1_500)
    expect(getLatencyMs(10, 0)).toBe(0)
  })

  it("builds a feature_used payload with only the expected fields", () => {
    expect(
      buildFeatureUsedEventProperties({
        feature: ANALYTICS_FEATURE.PAGE_TRANSLATION,
        surface: ANALYTICS_SURFACE.POPUP,
        outcome: "success",
        startedAt: 0,
        finishedAt: 1_500,
        provider: "openai",
        backend_kind: "llm",
        translation_mode: "bilingual",
        target_language: "zh-Hans",
        source_language: "ja",
      }),
    ).toEqual({
      feature: ANALYTICS_FEATURE.PAGE_TRANSLATION,
      surface: ANALYTICS_SURFACE.POPUP,
      outcome: "success",
      latency_ms: 1_500,
      provider: "openai",
      backend_kind: "llm",
      translation_mode: "bilingual",
      target_language: "zh-Hans",
      source_language: "ja",
    })
  })

  it("includes optional custom action metadata when provided", () => {
    expect(
      buildFeatureUsedEventProperties({
        feature: ANALYTICS_FEATURE.CUSTOM_AI_ACTION,
        surface: ANALYTICS_SURFACE.CONTEXT_MENU,
        outcome: "success",
        startedAt: 100,
        finishedAt: 600,
        action_id: "dictionary",
        action_name: "Dictionary",
        provider: "read-frog-built-in-ai",
        backend_kind: "llm",
      }),
    ).toEqual({
      feature: ANALYTICS_FEATURE.CUSTOM_AI_ACTION,
      surface: ANALYTICS_SURFACE.CONTEXT_MENU,
      outcome: "success",
      latency_ms: 500,
      action_id: "dictionary",
      action_name: "Dictionary",
      provider: "read-frog-built-in-ai",
      backend_kind: "llm",
    })
  })

  it("reports char_count from the tracked use, not from the usage context", async () => {
    sendMessageMock.mockResolvedValue(undefined)
    const context = createFeatureUsageContext(
      ANALYTICS_FEATURE.TRANSLATION_HUB,
      ANALYTICS_SURFACE.TRANSLATION_HUB,
      0,
    )

    expect(context).not.toHaveProperty("char_count")

    await trackFeatureAttempt(
      {
        ...context,
        provider: "openai",
        backend_kind: "llm",
        char_count: 42,
        target_language: "zh-Hans",
      },
      async () => "translated",
    )

    expect(sendMessageMock).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      expect.objectContaining({
        feature: ANALYTICS_FEATURE.TRANSLATION_HUB,
        outcome: "success",
        char_count: 42,
      }),
    )
  })

  it("tracks feature usage with the expected event payload", async () => {
    sendMessageMock.mockResolvedValue(undefined)

    const input = {
      feature: ANALYTICS_FEATURE.PAGE_TRANSLATION,
      surface: ANALYTICS_SURFACE.POPUP,
      outcome: "success" as const,
      startedAt: 0,
      finishedAt: 1_500,
      provider: "openai" as const,
      backend_kind: "llm" as const,
      translation_mode: "bilingual" as const,
      target_language: "zh-Hans" as const,
    }

    await expect(trackFeatureUsed(input)).resolves.toBeUndefined()

    expect(sendMessageMock).toHaveBeenCalledOnce()
    expect(sendMessageMock).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      buildFeatureUsedEventProperties(input),
    )
  })

  it("swallows analytics upload failures", async () => {
    const logs = captureLogs()
    sendMessageMock.mockRejectedValueOnce(new Error("upload failed"))

    await expect(
      trackFeatureUsed({
        feature: ANALYTICS_FEATURE.PAGE_TRANSLATION,
        surface: ANALYTICS_SURFACE.POPUP,
        outcome: "failure",
        startedAt: 0,
        finishedAt: 1_500,
        provider: "openai",
        backend_kind: "llm",
        translation_mode: "bilingual",
        target_language: "zh-Hans",
      }),
    ).resolves.toBeUndefined()

    expect(logs.filter((record) => record.level === "warn")).toHaveLength(1)
  })

  describe("a feature attempt", () => {
    const PROPERTIES = {
      provider: "openai",
      backend_kind: "llm",
      target_language: "zh-Hans",
      ai_segmentation: "whole",
    } as const

    function startAttempt() {
      sendMessageMock.mockResolvedValue(undefined)
      const attempt = startFeatureAttempt(
        createFeatureUsageContext(
          ANALYTICS_FEATURE.VIDEO_SUBTITLES,
          ANALYTICS_SURFACE.VIDEO_SUBTITLES,
          0,
        ),
      )
      attempt.set(PROPERTIES)
      return attempt
    }

    function sentEvents() {
      return sendMessageMock.mock.calls.map(([, event]) => event)
    }

    it("sends one event however often it is ended", () => {
      const attempt = startAttempt()

      attempt.succeed()
      attempt.fail(new Error("late"))
      attempt.settle()

      expect(sentEvents()).toEqual([expect.objectContaining({ ...PROPERTIES, outcome: "success" })])
    })

    it("classifies the error it failed with", () => {
      const attempt = startAttempt()

      attempt.fail(new TypeError("Failed to fetch"))

      expect(sentEvents()).toEqual([
        expect.objectContaining({ outcome: "failure", failure_reason: "network" }),
      ])
    })

    it("sends nothing when it never learned its properties", () => {
      const attempt = startFeatureAttempt(
        createFeatureUsageContext(
          ANALYTICS_FEATURE.VIDEO_SUBTITLES,
          ANALYTICS_SURFACE.VIDEO_SUBTITLES,
        ),
      )

      attempt.fail(new Error("before the config loaded"))

      expect(sentEvents()).toEqual([])
    })

    it("sends nothing when it is cancelled with no failure held", () => {
      startAttempt().settle()

      expect(sentEvents()).toEqual([])
    })

    it("sends a held failure only when nothing replaces it", () => {
      const cancelled = startAttempt()
      cancelled.holdFailure(new TypeError("Failed to fetch"))
      expect(sentEvents()).toEqual([])
      cancelled.settle()

      const retried = startAttempt()
      retried.holdFailure(new Error("during the ad"))
      retried.succeed()

      expect(sentEvents()).toEqual([
        expect.objectContaining({ outcome: "failure", failure_reason: "network" }),
        expect.objectContaining({ outcome: "success" }),
      ])
    })

    it("times a restarted attempt from the restart", () => {
      const attempt = startAttempt()

      attempt.restart()
      attempt.succeed()

      expect(sentEvents()[0].latency_ms).toBeLessThan(60_000)
    })
  })
})
