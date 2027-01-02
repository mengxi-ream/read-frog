import type { CaptureResult, PostHog } from "posthog-js/dist/module.no-external"
import type { FeatureUsageCache } from "../analytics-feature-cache"
import type {
  DifficultWordsLevelEvent,
  ExperimentExposedEvent,
  FeatureUsedEventProperties,
} from "@/types/analytics"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  createBackgroundAnalytics,
  filterAnalyticsCaptureResult,
  resolveDistinctIdOverride,
} from "../analytics"

type PostHogCaptureMock = (...args: Parameters<PostHog["capture"]>) => void
type PostHogInitMock = (...args: Parameters<PostHog["init"]>) => void
type PostHogRegisterMock = (...args: Parameters<PostHog["register"]>) => void

const DEFAULT_FEATURE_PROVIDER = {
  provider: "openai",
  backend_kind: "llm",
} as const

const PAGE_EVENT_FIELDS = {
  ...DEFAULT_FEATURE_PROVIDER,
  target_language: "zh-Hans",
  translation_mode: "bilingual",
  source_language: "ja",
} as const

const TTS_EVENT = {
  feature: "text_to_speech",
  surface: "tts_settings",
  outcome: "success",
  latency_ms: 100,
  ...DEFAULT_FEATURE_PROVIDER,
} as const

describe("background analytics", () => {
  let storageGetItemMock = vi.fn<(key: string) => Promise<unknown>>()
  let storageSetItemMock = vi.fn<(key: string, value: unknown) => Promise<void>>()
  let posthogInitMock = vi.fn<PostHogInitMock>()
  let posthogCaptureMock = vi.fn<PostHogCaptureMock>()
  let posthogRegisterMock = vi.fn<PostHogRegisterMock>()
  let loggerWarnMock = vi.fn<(...args: unknown[]) => void>()

  function createAnalytics(overrides?: {
    apiHost?: string
    apiKey?: string
    browserBrand?: string
    defaultAnalyticsEnabled?: boolean
    distinctIdOverride?: string
    featureUsageCache?: FeatureUsageCache
    getCurrentDate?: () => Date
  }) {
    const apiHost =
      overrides && "apiHost" in overrides ? overrides.apiHost : "https://us.i.posthog.com"
    const apiKey = overrides && "apiKey" in overrides ? overrides.apiKey : "phc_test"

    return createBackgroundAnalytics({
      apiHost,
      apiKey,
      browserBrand: overrides?.browserBrand,
      createDistinctId: () => "generated-install-id",
      defaultAnalyticsEnabled: overrides?.defaultAnalyticsEnabled ?? true,
      distinctIdOverride: overrides?.distinctIdOverride,
      extensionVersion: "1.0.0",
      featureUsageCache: overrides?.featureUsageCache,
      getCurrentDate: overrides?.getCurrentDate ?? (() => new Date("2026-07-14T12:00:00.000Z")),
      getStorageItem: storageGetItemMock,
      posthog: {
        init: posthogInitMock,
        capture: posthogCaptureMock,
        register: posthogRegisterMock,
      },
      setStorageItem: storageSetItemMock,
      warn: (...args) => loggerWarnMock(...args),
    })
  }

  function mockEnabledAnalyticsStorage() {
    storageGetItemMock.mockImplementation(async (key: string) => {
      if (key === "local:analyticsEnabled") {
        return true
      }
      if (key === "local:analyticsInstallId") {
        return "install-123"
      }
      return undefined
    })
  }

  function createMemoryFeatureUsageCache() {
    const lastReportedDays = new Map<string, string>()
    const cache: FeatureUsageCache = {
      getLastReportedDay: vi.fn<FeatureUsageCache["getLastReportedDay"]>(async (feature) =>
        lastReportedDays.get(feature),
      ),
      setLastReportedDay: vi.fn<FeatureUsageCache["setLastReportedDay"]>(async (feature, day) => {
        lastReportedDays.set(feature, day)
      }),
    }

    return { cache, lastReportedDays }
  }

  beforeEach(() => {
    storageGetItemMock = vi.fn<(key: string) => Promise<unknown>>()
    storageSetItemMock = vi
      .fn<(key: string, value: unknown) => Promise<void>>()
      .mockResolvedValue(undefined)
    posthogInitMock = vi.fn<PostHogInitMock>()
    posthogCaptureMock = vi.fn<PostHogCaptureMock>()
    posthogRegisterMock = vi.fn<PostHogRegisterMock>()
    loggerWarnMock = vi.fn<(...args: unknown[]) => void>()
  })

  it("registers a handler that initializes PostHog with the shared anonymous distinct ID", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 1_500,
      ...PAGE_EVENT_FIELDS,
    })

    expect(posthogInitMock).toHaveBeenCalledWith(
      "phc_test",
      expect.objectContaining({
        api_host: "https://us.i.posthog.com",
        autocapture: false,
        before_send: expect.any(Function),
        save_campaign_params: false,
        save_referrer: false,
        capture_pageview: false,
        capture_pageleave: false,
        disable_external_dependency_loading: true,
        disable_session_recording: true,
        advanced_disable_flags: true,
        person_profiles: "never",
        persistence: "memory",
        respect_dnt: true,
        bootstrap: {
          distinctID: "install-123",
        },
      }),
    )
    expect(posthogRegisterMock).toHaveBeenCalledWith({
      extension_version: "1.0.0",
    })
    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", {
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 1_500,
      ...PAGE_EVENT_FIELDS,
    })
    expect(storageSetItemMock).not.toHaveBeenCalled()
  })

  it("sends the name the browser gives itself with every event, where there is one", async () => {
    mockEnabledAnalyticsStorage()

    const { captureFeatureUsedEventInBackground } = createAnalytics({
      browserBrand: "Microsoft Edge",
    })
    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "floating_button",
      outcome: "success",
      latency_ms: 1_500,
      ...PAGE_EVENT_FIELDS,
    })

    expect(posthogRegisterMock).toHaveBeenCalledWith({
      extension_version: "1.0.0",
      browser_brand: "Microsoft Edge",
    })
  })

  it("records which Built-in AI model ran a feature, through the PostHog property filter", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 900,
      ...PAGE_EVENT_FIELDS,
      provider: "read-frog-built-in-ai",
      backend_kind: "llm",
      built_in_ai_model: "gpt-6.2-sol",
    })

    const expected = {
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 900,
      ...PAGE_EVENT_FIELDS,
      provider: "read-frog-built-in-ai",
      backend_kind: "llm",
      built_in_ai_model: "gpt-6.2-sol",
    }
    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", expected)

    // The client runs before_send after capture is called: the model has to
    // get past the filter there to reach PostHog.
    const [event, properties] = posthogCaptureMock.mock.calls.at(-1) as [string, object]
    const filtered = filterAnalyticsCaptureResult({
      event,
      properties,
      timestamp: new Date("2026-03-16T19:02:43.960Z"),
      uuid: "test-uuid",
    } as unknown as CaptureResult)?.properties

    expect(filtered).toEqual(expected)
  })

  it("downgrades a legacy TTS message without provider fields to unknown/unknown", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    const legacyProperties = {
      feature: "text_to_speech",
      surface: "tts_settings",
      outcome: "success",
      latency_ms: 250,
    } as unknown as FeatureUsedEventProperties

    await captureFeatureUsedEventInBackground(legacyProperties)

    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", {
      ...legacyProperties,
      provider: "unknown",
      backend_kind: "unknown",
    })
  })

  it("does not add a target language to non-translation feature events", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground({
      feature: "text_to_speech",
      surface: "tts_settings",
      outcome: "success",
      latency_ms: 100,
      ...DEFAULT_FEATURE_PROVIDER,
    })

    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", {
      feature: "text_to_speech",
      surface: "tts_settings",
      outcome: "success",
      latency_ms: 100,
      ...DEFAULT_FEATURE_PROVIDER,
    })
  })

  it("forwards text-to-speech events from the Translation Hub", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground(
      { ...TTS_EVENT, surface: "translation_hub" },
      { id: 42, url: "chrome-extension://abc/translation-hub.html" },
    )

    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", {
      ...TTS_EVENT,
      surface: "translation_hub",
    })
  })

  it("keeps the language a reading was in and how it was chosen, and drops values it doesn't know", async () => {
    storageGetItemMock
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce("install-123")
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce("install-123")

    await createAnalytics().captureFeatureUsedEventInBackground({
      ...TTS_EVENT,
      language_source: "picked",
      speech_language: "nl",
    })
    expect(posthogCaptureMock).toHaveBeenLastCalledWith("feature_used", {
      ...TTS_EVENT,
      language_source: "picked",
      speech_language: "nl",
    })

    await createAnalytics().captureFeatureUsedEventInBackground({
      ...TTS_EVENT,
      language_source: "guessed",
      speech_language: "klingon",
    } as unknown as FeatureUsedEventProperties)
    expect(posthogCaptureMock).toHaveBeenLastCalledWith("feature_used", TTS_EVENT)
  })

  it("adds the sender tab's hostname and the char count to text feature events", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground(
      {
        feature: "selection_translation",
        surface: "selection_toolbar",
        outcome: "success",
        latency_ms: 100,
        char_count: 42,
        target_language: "ko",
        ...DEFAULT_FEATURE_PROVIDER,
      },
      { id: 42, url: "https://github.com/org/repo/issues/1?q=secret#frag" },
    )

    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", {
      feature: "selection_translation",
      surface: "selection_toolbar",
      outcome: "success",
      latency_ms: 100,
      char_count: 42,
      target_language: "ko",
      ...DEFAULT_FEATURE_PROVIDER,
      site_domain: "github.com",
    })
  })

  it("reports where difficult words were switched on, with the reader's language and the site", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")
    const event = {
      feature: "difficult_words",
      surface: "floating_button",
      outcome: "success",
      latency_ms: 0,
      provider: "unknown",
      backend_kind: "unknown",
      target_language: "zh-Hans",
    } as const

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground(event, { id: 42, url: "https://example.com/post" })
    await captureFeatureUsedEventInBackground(
      { ...event, surface: "selection_toolbar" } as unknown as typeof event,
      { id: 42, url: "https://example.com/post" },
    )

    expect(posthogCaptureMock).toHaveBeenCalledTimes(1)
    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", {
      ...event,
      site_domain: "example.com",
    })
  })

  it("reports a Chat turn with what it took and the site it was about", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")
    const event = {
      feature: "chat",
      surface: "side_panel",
      outcome: "success",
      latency_ms: 4200,
      provider: "read-frog-built-in-ai",
      backend_kind: "llm",
      built_in_ai_model: "claude-haiku-5-5",
      step_count: 3,
      tool_call_count: 2,
    } as const

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground(event, { id: 42, url: "https://example.com/post" })
    await captureFeatureUsedEventInBackground(
      { ...event, step_count: "many" } as unknown as typeof event,
      { id: 42, url: "https://example.com/post" },
    )

    expect(posthogCaptureMock).toHaveBeenCalledTimes(1)
    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", {
      ...event,
      site_domain: "example.com",
    })
  })

  it("reports no site domain for non-web tabs", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground(
      { ...TTS_EVENT },
      { id: 42, url: "chrome-extension://abc/translation-hub.html" },
    )

    expect(posthogCaptureMock).toHaveBeenCalledWith(
      "feature_used",
      expect.not.objectContaining({ site_domain: expect.anything() }),
    )
  })

  it("forwards the page source language and translation mode from the sender", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground(
      {
        feature: "page_translation",
        surface: "popup",
        outcome: "success",
        latency_ms: 100,
        ...PAGE_EVENT_FIELDS,
      },
      { id: 42, url: "https://www.nikkei.com/article/1" },
    )

    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", {
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
      site_domain: "www.nikkei.com",
    })
  })

  it("takes languages only as tags, not as the ISO 639-3 codes builds before tags reported", async () => {
    storageGetItemMock.mockImplementation(async (key) =>
      key.endsWith("analyticsInstallId") ? "install-123" : true,
    )

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    const pageEvent = {
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    }
    await captureFeatureUsedEventInBackground({
      ...pageEvent,
      target_language: "zh-Hans",
      source_language: "jpn",
    } as unknown as FeatureUsedEventProperties)
    await captureFeatureUsedEventInBackground({
      ...pageEvent,
      target_language: "cmn",
    } as unknown as FeatureUsedEventProperties)

    // The source is left out, and an event without a target is dropped.
    const { source_language: _source, ...withoutSource } = pageEvent
    expect(posthogCaptureMock).toHaveBeenCalledTimes(1)
    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", withoutSource)
  })

  it("drops properties that the reported feature does not define", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground({
      ...TTS_EVENT,
      char_count: 7,
      target_language: "zh-Hans",
      source_language: "ja",
      translation_mode: "bilingual",
    } as unknown as FeatureUsedEventProperties)

    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", TTS_EVENT)
  })

  it("drops an incomplete page event instead of inventing required fields", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground(
      {
        feature: "page_translation",
        surface: "popup",
        outcome: "success",
        latency_ms: 100,
        ...DEFAULT_FEATURE_PROVIDER,
      } as unknown as FeatureUsedEventProperties,
      { id: 42, url: "https://github.com/" },
    )

    expect(posthogCaptureMock).not.toHaveBeenCalled()
    expect(loggerWarnMock).toHaveBeenCalled()
  })

  it("says what AI segmentation was set to, and drops the event of an older page without it", async () => {
    mockEnabledAnalyticsStorage()
    const { captureFeatureUsedEventInBackground } = createAnalytics()
    const event = {
      ...DEFAULT_FEATURE_PROVIDER,
      feature: "video_subtitles",
      surface: "video_subtitles",
      outcome: "success",
      latency_ms: 100,
      target_language: "zh-Hans",
      ai_segmentation: "no_ai",
    } as const
    const { ai_segmentation: _use, ...withoutUse } = event

    await captureFeatureUsedEventInBackground(withoutUse as never)
    await captureFeatureUsedEventInBackground({ ...event, ai_segmentation: "maybe" as never })
    await captureFeatureUsedEventInBackground(event)

    expect(posthogCaptureMock).toHaveBeenCalledExactlyOnceWith("feature_used", event)
  })

  it("drops an unknown note-suggestion stage without throwing", async () => {
    storageGetItemMock.mockResolvedValueOnce(true)
    const { captureFeatureUsedEventInBackground } = createAnalytics()

    await expect(
      captureFeatureUsedEventInBackground({
        feature: "note_suggestion",
        surface: "selection_toolbar",
        outcome: "success",
        latency_ms: 100,
        action_id: "unexpected_stage",
        ...DEFAULT_FEATURE_PROVIDER,
      } as unknown as FeatureUsedEventProperties),
    ).resolves.toBeUndefined()

    expect(posthogCaptureMock).not.toHaveBeenCalled()
  })

  it("keeps only an event's own built_in_ai_model through the filter, and drops every other model key", () => {
    const filtered = filterAnalyticsCaptureResult({
      event: "feature_used",
      properties: {
        built_in_ai_model: "gpt-6-luna",
        model: "private-model",
        modelId: "private-model",
        custom_model: "private-model",
        nested: { built_in_ai_model: "private-model" },
      },
      $set: { built_in_ai_model: "private-model" },
      timestamp: new Date("2026-03-16T19:02:43.960Z"),
      uuid: "test-uuid",
    } as unknown as CaptureResult) as CaptureResult & { $set?: Record<string, unknown> }

    expect(filtered.properties).toEqual({ built_in_ai_model: "gpt-6-luna", nested: {} })
    expect(filtered.$set).toEqual({})
  })

  it("keeps site_domain and char_count through the PostHog property filter", () => {
    const filtered = filterAnalyticsCaptureResult({
      event: "feature_used",
      properties: { site_domain: "github.com", char_count: 42 },
      timestamp: new Date("2026-03-16T19:02:43.960Z"),
      uuid: "test-uuid",
    }).properties

    expect(filtered).toEqual({ site_domain: "github.com", char_count: 42 })
  })

  it("keeps reporting repeated feature events when no cache is configured", async () => {
    mockEnabledAnalyticsStorage()
    const { captureFeatureUsedEventInBackground } = createAnalytics()
    const properties: FeatureUsedEventProperties = {
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    }

    await captureFeatureUsedEventInBackground(properties)
    await captureFeatureUsedEventInBackground(properties)

    expect(posthogCaptureMock).toHaveBeenCalledTimes(2)
  })

  it("reports only the first event for a feature each Shanghai day", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    const { captureFeatureUsedEventInBackground } = createAnalytics({
      featureUsageCache: cache,
    })

    await captureFeatureUsedEventInBackground({
      feature: "text_to_speech",
      surface: "context_menu",
      outcome: "failure",
      latency_ms: 100,
      ...DEFAULT_FEATURE_PROVIDER,
    })
    await captureFeatureUsedEventInBackground({
      feature: "text_to_speech",
      surface: "selection_toolbar",
      outcome: "success",
      latency_ms: 200,
      ...DEFAULT_FEATURE_PROVIDER,
    })

    expect(posthogCaptureMock).toHaveBeenCalledOnce()
    expect(posthogCaptureMock).toHaveBeenCalledWith("feature_used", {
      feature: "text_to_speech",
      surface: "context_menu",
      outcome: "failure",
      latency_ms: 100,
      ...DEFAULT_FEATURE_PROVIDER,
    })
    expect(cache.setLastReportedDay).toHaveBeenCalledOnce()
  })

  it("reports different features independently on the same day", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    const { captureFeatureUsedEventInBackground } = createAnalytics({
      featureUsageCache: cache,
    })

    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    })
    await captureFeatureUsedEventInBackground({
      feature: "text_to_speech",
      surface: "tts_settings",
      outcome: "success",
      latency_ms: 200,
      ...DEFAULT_FEATURE_PROVIDER,
    })

    expect(posthogCaptureMock).toHaveBeenCalledTimes(2)
    expect(cache.setLastReportedDay).toHaveBeenCalledTimes(2)
  })

  it("records every note-suggestion funnel step on the same day, bypassing the daily cache", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    const { captureFeatureUsedEventInBackground } = createAnalytics({
      featureUsageCache: cache,
    })

    await captureFeatureUsedEventInBackground({
      feature: "note_suggestion",
      surface: "selection_toolbar",
      outcome: "success",
      latency_ms: 100,
      ...DEFAULT_FEATURE_PROVIDER,
      action_id: "suggestion_shown",
    })
    await captureFeatureUsedEventInBackground({
      feature: "note_suggestion",
      surface: "selection_toolbar",
      outcome: "success",
      latency_ms: 200,
      ...DEFAULT_FEATURE_PROVIDER,
      action_id: "suggestion_accepted",
      action_name: "Dictionary",
    })

    // Both funnel steps captured; the daily cache is never consulted for them.
    expect(posthogCaptureMock).toHaveBeenCalledTimes(2)
    expect(cache.getLastReportedDay).not.toHaveBeenCalled()
    expect(cache.setLastReportedDay).not.toHaveBeenCalled()
  })

  // A feature-wide throttle kept only a day's first outcome, so a dictionary
  // that worked once and then failed read as working all day; one event per
  // attempt would send a hostname for every run instead.
  it("records each custom-action outcome and failure reason once a day", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    const { captureFeatureUsedEventInBackground } = createAnalytics({
      featureUsageCache: cache,
    })
    const attempt = {
      feature: "custom_ai_action" as const,
      surface: "selection_toolbar" as const,
      latency_ms: 40,
      ...DEFAULT_FEATURE_PROVIDER,
      action_id: "default-dictionary",
      action_name: "Dictionary",
    }
    const missingKey = {
      ...attempt,
      outcome: "failure" as const,
      failure_reason: "missing_api_key" as const,
    }
    const rateLimited = { ...missingKey, failure_reason: "rate_limited" as const }

    await captureFeatureUsedEventInBackground({ ...attempt, outcome: "success" })
    await captureFeatureUsedEventInBackground(missingKey)
    await captureFeatureUsedEventInBackground({ ...attempt, outcome: "success" })
    await captureFeatureUsedEventInBackground(missingKey)
    await captureFeatureUsedEventInBackground(rateLimited)

    expect(posthogCaptureMock).toHaveBeenCalledTimes(3)
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(1, "feature_used", {
      ...attempt,
      outcome: "success",
    })
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(2, "feature_used", missingKey)
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(3, "feature_used", rateLimited)
  })

  // A turn's event names the site it was about, so one event a turn would
  // send a hostname for every question. Kept to a day's first turn, a quota
  // used up later that day would never show.
  it("records each Chat outcome and failure reason once a day", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    const { captureFeatureUsedEventInBackground } = createAnalytics({
      featureUsageCache: cache,
    })
    const turn = {
      feature: "chat" as const,
      surface: "side_panel" as const,
      latency_ms: 4200,
      provider: "read-frog-built-in-ai" as const,
      backend_kind: "llm" as const,
      built_in_ai_model: "gpt-6-luna",
      step_count: 2,
      tool_call_count: 1,
    }
    const quotaUsedUp = {
      ...turn,
      outcome: "failure" as const,
      failure_reason: "quota_exceeded" as const,
    }
    const offline = { ...quotaUsedUp, failure_reason: "network" as const }

    await captureFeatureUsedEventInBackground({ ...turn, outcome: "success" })
    await captureFeatureUsedEventInBackground({ ...turn, outcome: "success", step_count: 5 })
    await captureFeatureUsedEventInBackground(quotaUsedUp)
    await captureFeatureUsedEventInBackground(quotaUsedUp)
    await captureFeatureUsedEventInBackground(offline)

    expect(posthogCaptureMock).toHaveBeenCalledTimes(3)
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(1, "feature_used", {
      ...turn,
      outcome: "success",
    })
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(2, "feature_used", quotaUsedUp)
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(3, "feature_used", offline)
  })

  it("keeps a failure reason only on failures and only when it is a known reason", async () => {
    mockEnabledAnalyticsStorage()
    const { captureFeatureUsedEventInBackground } = createAnalytics()
    const attempt = {
      feature: "custom_ai_action" as const,
      surface: "selection_toolbar" as const,
      latency_ms: 40,
      ...DEFAULT_FEATURE_PROVIDER,
      action_id: "default-dictionary",
    }

    await captureFeatureUsedEventInBackground({
      ...attempt,
      outcome: "success",
      failure_reason: "network",
    })
    await captureFeatureUsedEventInBackground({
      ...attempt,
      outcome: "failure",
      failure_reason: "gremlins" as never,
    })

    expect(posthogCaptureMock).toHaveBeenNthCalledWith(1, "feature_used", {
      ...attempt,
      outcome: "success",
    })
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(2, "feature_used", {
      ...attempt,
      outcome: "failure",
    })
  })

  it("records both note-save steps and drops malformed ones", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    const { captureFeatureUsedEventInBackground } = createAnalytics({
      featureUsageCache: cache,
    })
    const requested = {
      feature: "note_save" as const,
      surface: "selection_toolbar" as const,
      outcome: "success" as const,
      latency_ms: 0,
      ...DEFAULT_FEATURE_PROVIDER,
      action_id: "save_requested" as const,
      save_source: "note_suggestion" as const,
      note_count: 2,
      edited_note_count: 1,
      destination: "notebase" as const,
    }
    const { edited_note_count: _editedNoteCount, ...requestedWithoutEdits } = requested
    const completed = {
      ...requestedWithoutEdits,
      outcome: "failure" as const,
      latency_ms: 900,
      action_id: "save_completed" as const,
      path: "after_login" as const,
      is_guide: true,
      failure_reason: "note_limit" as const,
    }
    const { failure_reason: _failureReason, ...completedWithoutFailure } = completed
    const duplicateInAnki = {
      ...completedWithoutFailure,
      outcome: "success" as const,
      path: "direct" as const,
      is_guide: false,
      destination: "anki" as const,
      duplicate: true as const,
    }

    await captureFeatureUsedEventInBackground(requested)
    await captureFeatureUsedEventInBackground(completed)
    await captureFeatureUsedEventInBackground(duplicateInAnki)
    await captureFeatureUsedEventInBackground({ ...requested, destination: "dropbox" as never })
    await captureFeatureUsedEventInBackground({ ...completed, destination: undefined as never })
    await captureFeatureUsedEventInBackground({ ...completed, path: "teleport" as never })
    await captureFeatureUsedEventInBackground({ ...requested, save_source: "popup" as never })
    await captureFeatureUsedEventInBackground({ ...requested, action_id: "save_maybe" as never })
    await captureFeatureUsedEventInBackground({ ...requested, surface: "video_subtitles" })
    await captureFeatureUsedEventInBackground({ ...requested, surface: "popup" as never })
    // More notes edited than saved, or none counted at all, is not a real save.
    await captureFeatureUsedEventInBackground({ ...requested, edited_note_count: 3 })
    await captureFeatureUsedEventInBackground({ ...requested, edited_note_count: -1 })
    await captureFeatureUsedEventInBackground({
      ...requestedWithoutEdits,
    } as unknown as typeof requested)

    expect(posthogCaptureMock).toHaveBeenCalledTimes(4)
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(1, "feature_used", requested)
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(2, "feature_used", completed)
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(3, "feature_used", duplicateInAnki)
    expect(posthogCaptureMock).toHaveBeenNthCalledWith(4, "feature_used", {
      ...requested,
      surface: "video_subtitles",
    })
    expect(cache.getLastReportedDay).not.toHaveBeenCalled()
  })

  it("reports a feature again after the Shanghai calendar day changes", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    let currentDate = new Date("2026-07-13T15:59:59.999Z")
    const { captureFeatureUsedEventInBackground } = createAnalytics({
      featureUsageCache: cache,
      getCurrentDate: () => currentDate,
    })
    const properties: FeatureUsedEventProperties = {
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    }

    await captureFeatureUsedEventInBackground(properties)
    await captureFeatureUsedEventInBackground(properties)
    currentDate = new Date("2026-07-13T16:00:00.000Z")
    await captureFeatureUsedEventInBackground(properties)

    expect(posthogCaptureMock).toHaveBeenCalledTimes(2)
    expect(cache.setLastReportedDay).toHaveBeenNthCalledWith(1, "page_translation", "2026-07-13")
    expect(cache.setLastReportedDay).toHaveBeenNthCalledWith(2, "page_translation", "2026-07-14")
  })

  it("serializes concurrent events for the same feature", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    const { captureFeatureUsedEventInBackground } = createAnalytics({
      featureUsageCache: cache,
    })
    const properties: FeatureUsedEventProperties = {
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    }

    await Promise.all([
      captureFeatureUsedEventInBackground(properties),
      captureFeatureUsedEventInBackground(properties),
    ])

    expect(posthogCaptureMock).toHaveBeenCalledOnce()
    expect(cache.getLastReportedDay).toHaveBeenCalledTimes(2)
    expect(cache.setLastReportedDay).toHaveBeenCalledOnce()
  })

  it("uses persisted cache state after background analytics is recreated", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    const properties: FeatureUsedEventProperties = {
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    }

    await createAnalytics({ featureUsageCache: cache }).captureFeatureUsedEventInBackground(
      properties,
    )
    await createAnalytics({ featureUsageCache: cache }).captureFeatureUsedEventInBackground(
      properties,
    )

    expect(posthogCaptureMock).toHaveBeenCalledOnce()
  })

  it("continues reporting when the feature cache cannot be read", async () => {
    mockEnabledAnalyticsStorage()
    const featureUsageCache: FeatureUsageCache = {
      getLastReportedDay: vi
        .fn<FeatureUsageCache["getLastReportedDay"]>()
        .mockRejectedValue(new Error("read failed")),
      setLastReportedDay: vi
        .fn<FeatureUsageCache["setLastReportedDay"]>()
        .mockResolvedValue(undefined),
    }
    const { captureFeatureUsedEventInBackground } = createAnalytics({ featureUsageCache })

    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    })

    expect(posthogCaptureMock).toHaveBeenCalledOnce()
    expect(featureUsageCache.setLastReportedDay).toHaveBeenCalledOnce()
    expect(loggerWarnMock).toHaveBeenCalledWith("Failed to read the daily feature usage cache", {
      error: expect.any(Error),
    })
  })

  it("keeps a captured event when the feature cache cannot be written", async () => {
    mockEnabledAnalyticsStorage()
    const featureUsageCache: FeatureUsageCache = {
      getLastReportedDay: vi
        .fn<FeatureUsageCache["getLastReportedDay"]>()
        .mockResolvedValue(undefined),
      setLastReportedDay: vi
        .fn<FeatureUsageCache["setLastReportedDay"]>()
        .mockRejectedValue(new Error("write failed")),
    }
    const { captureFeatureUsedEventInBackground } = createAnalytics({ featureUsageCache })

    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    })

    expect(posthogCaptureMock).toHaveBeenCalledOnce()
    expect(loggerWarnMock).toHaveBeenCalledWith("Failed to write the daily feature usage cache", {
      error: expect.any(Error),
    })
  })

  it("does not cache a feature when capture fails", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    posthogCaptureMock.mockImplementationOnce(() => {
      throw new Error("capture failed")
    })
    const { captureFeatureUsedEventInBackground } = createAnalytics({
      featureUsageCache: cache,
    })
    const properties: FeatureUsedEventProperties = {
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    }

    await captureFeatureUsedEventInBackground(properties)
    await captureFeatureUsedEventInBackground(properties)

    expect(posthogCaptureMock).toHaveBeenCalledTimes(2)
    expect(cache.setLastReportedDay).toHaveBeenCalledOnce()
  })

  it("does not initialize PostHog when analytics is disabled", async () => {
    storageGetItemMock.mockResolvedValueOnce(false)

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 1_500,
      ...PAGE_EVENT_FIELDS,
    })

    expect(posthogInitMock).not.toHaveBeenCalled()
    expect(posthogCaptureMock).not.toHaveBeenCalled()
  })

  it("records every Built-in AI prompt and what was done about it, without the daily cache", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    const { captureBuiltInAiPromptEventInBackground } = createAnalytics({
      featureUsageCache: cache,
    })

    const shown = {
      event: "built_in_ai_prompt_shown",
      properties: {
        feature: "video_subtitles",
        kind: "upgrade",
        presentation: "dialog",
        trigger: "auto",
      },
    } as const
    await captureBuiltInAiPromptEventInBackground(shown)
    await captureBuiltInAiPromptEventInBackground(shown)
    const action = {
      event: "built_in_ai_prompt_action",
      properties: {
        feature: "video_subtitles",
        kind: "upgrade",
        presentation: "dialog",
        trigger: "auto",
        action: "machine_translation",
      },
    } as const
    await captureBuiltInAiPromptEventInBackground(action)

    expect(posthogCaptureMock.mock.calls).toEqual([
      ["built_in_ai_prompt_shown", shown.properties],
      ["built_in_ai_prompt_shown", shown.properties],
      ["built_in_ai_prompt_action", action.properties],
    ])
    expect(cache.getLastReportedDay).not.toHaveBeenCalled()
  })

  it("records every side panel tool opened and Start review, and Chat's review summary once a day", async () => {
    const stored = new Map<string, unknown>([
      ["local:analyticsEnabled", true],
      ["local:analyticsInstallId", "install-123"],
    ])
    storageGetItemMock.mockImplementation(async (key: string) => stored.get(key))
    storageSetItemMock.mockImplementation(async (key: string, value: unknown) => {
      stored.set(key, value)
    })
    let now = new Date("2026-12-17T03:00:00.000Z")
    const { captureSidePanelEventInBackground } = createAnalytics({ getCurrentDate: () => now })

    const opened = {
      event: "side_panel_tool_opened",
      properties: { tool: "review", via: "rail", due_count: 32 },
    } as const
    const clicked = {
      event: "review_start_clicked",
      properties: { surface: "chat_summary", due_count: 32 },
    } as const
    const shown = { event: "chat_review_summary_shown", properties: { due_count: 32 } } as const
    await captureSidePanelEventInBackground(opened)
    await captureSidePanelEventInBackground(opened)
    await captureSidePanelEventInBackground(shown)
    await captureSidePanelEventInBackground(shown)
    await captureSidePanelEventInBackground(clicked)
    now = new Date("2026-12-18T03:00:00.000Z")
    await captureSidePanelEventInBackground(shown)

    expect(posthogCaptureMock.mock.calls).toEqual([
      ["side_panel_tool_opened", opened.properties],
      ["side_panel_tool_opened", opened.properties],
      ["chat_review_summary_shown", shown.properties],
      ["review_start_clicked", clicked.properties],
      ["chat_review_summary_shown", shown.properties],
    ])
  })

  it("counts Chat's review summary once when two panels report it at the same moment", async () => {
    const stored = new Map<string, unknown>([
      ["local:analyticsEnabled", true],
      ["local:analyticsInstallId", "install-123"],
    ])
    storageGetItemMock.mockImplementation(async (key: string) => stored.get(key))
    storageSetItemMock.mockImplementation(async (key: string, value: unknown) => {
      stored.set(key, value)
    })
    const { captureSidePanelEventInBackground } = createAnalytics({
      getCurrentDate: () => new Date("2026-12-17T03:00:00.000Z"),
    })
    const shown = { event: "chat_review_summary_shown", properties: { due_count: 32 } } as const

    await Promise.all([
      captureSidePanelEventInBackground(shown),
      captureSidePanelEventInBackground(shown),
    ])

    expect(posthogCaptureMock).toHaveBeenCalledExactlyOnceWith(
      "chat_review_summary_shown",
      shown.properties,
    )
  })

  it("drops a malformed side panel event, and a cards-due count on a tool other than Review", async () => {
    mockEnabledAnalyticsStorage()
    const { captureSidePanelEventInBackground } = createAnalytics()

    await captureSidePanelEventInBackground({
      event: "side_panel_tool_opened",
      properties: { tool: "chat", via: "rail", due_count: 3 },
    })
    await captureSidePanelEventInBackground({
      event: "review_start_clicked",
      properties: { surface: "popup", due_count: 3 },
    } as never)
    await captureSidePanelEventInBackground({
      event: "chat_review_summary_shown",
      properties: { due_count: -1 },
    })
    await captureSidePanelEventInBackground({
      event: "side_panel_tool_opened",
      properties: { tool: "translate", via: "shortcut", page_url: "https://example.com" },
    } as never)

    expect(posthogCaptureMock.mock.calls).toEqual([
      ["side_panel_tool_opened", { tool: "translate", via: "shortcut" }],
    ])
  })

  it("records a question asked under a selection card, with the action's id only for an action", async () => {
    mockEnabledAnalyticsStorage()
    const { captureSidePanelEventInBackground } = createAnalytics()

    await captureSidePanelEventInBackground({
      event: "chat_follow_up_sent",
      properties: { card: "action", action_id: "default-dictionary", shown: true },
    })
    await captureSidePanelEventInBackground({
      event: "chat_follow_up_sent",
      properties: { card: "translation", shown: false },
    })
    await captureSidePanelEventInBackground({
      event: "chat_follow_up_sent",
      properties: { card: "action", shown: true },
    })
    await captureSidePanelEventInBackground({
      event: "chat_follow_up_sent",
      properties: { card: "translation", action_id: "x", shown: true },
    })
    await captureSidePanelEventInBackground({
      event: "chat_follow_up_sent",
      properties: { card: "subtitle", shown: true },
    } as never)

    expect(posthogCaptureMock.mock.calls).toEqual([
      ["chat_follow_up_sent", { card: "action", action_id: "default-dictionary", shown: true }],
      ["chat_follow_up_sent", { card: "translation", shown: false }],
    ])
  })

  it("sends Chat opened from annotation mode with the number of highlights, and drops a malformed one", async () => {
    mockEnabledAnalyticsStorage()
    const { captureSidePanelEventInBackground } = createAnalytics()

    await captureSidePanelEventInBackground({
      event: "chat_highlights_opened",
      properties: { count: 6, shown: true },
    })
    await captureSidePanelEventInBackground({
      event: "chat_highlights_opened",
      properties: { count: 2, shown: false, words: ["aplomb"] },
    } as never)
    await captureSidePanelEventInBackground({
      event: "chat_highlights_opened",
      properties: { count: -1, shown: true },
    })
    await captureSidePanelEventInBackground({
      event: "chat_highlights_opened",
      properties: { count: 3 },
    } as never)

    expect(posthogCaptureMock.mock.calls).toEqual([
      ["chat_highlights_opened", { count: 6, shown: true }],
      ["chat_highlights_opened", { count: 2, shown: false }],
    ])
  })

  it("sends no side panel event with analytics off", async () => {
    storageGetItemMock.mockImplementation(async (key: string) =>
      key === "local:analyticsEnabled" ? false : undefined,
    )
    const { captureSidePanelEventInBackground } = createAnalytics()

    await captureSidePanelEventInBackground({
      event: "chat_review_summary_shown",
      properties: { due_count: 1 },
    })

    expect(posthogCaptureMock).not.toHaveBeenCalled()
    expect(storageSetItemMock).not.toHaveBeenCalled()
  })

  describe("the difficult-words level picker's events", () => {
    const shown = (lang: string) =>
      ({ event: "difficult_words_level_shown", properties: { lang } }) as DifficultWordsLevelEvent

    it("sends each with only its own fields", async () => {
      mockEnabledAnalyticsStorage()
      const { captureDifficultWordsLevelEventInBackground } = createAnalytics()
      const extra = { level: "B1", word: "aplomb", site_domain: "example.com" }

      for (const event of [
        { event: "difficult_words_level_shown", properties: { lang: "en", method: "close" } },
        { event: "difficult_words_level_picked", properties: { lang: "zh-Hans" } },
        { event: "difficult_words_level_dismissed", properties: { lang: "ja", method: "close" } },
        {
          event: "difficult_words_level_dismissed",
          properties: { lang: "fr", method: "scan_off" },
        },
        {
          event: "difficult_words_level_dismissed",
          properties: { lang: "es", method: "not_learning" },
        },
      ]) {
        await captureDifficultWordsLevelEventInBackground({
          ...event,
          properties: { ...event.properties, ...extra },
        } as never)
      }

      expect(posthogCaptureMock.mock.calls).toEqual([
        ["difficult_words_level_shown", { lang: "en" }],
        ["difficult_words_level_picked", { lang: "zh-Hans" }],
        ["difficult_words_level_dismissed", { lang: "ja", method: "close" }],
        ["difficult_words_level_dismissed", { lang: "fr", method: "scan_off" }],
        ["difficult_words_level_dismissed", { lang: "es", method: "not_learning" }],
      ])
    })

    it("drops one with an event, a language or a method it doesn't know", async () => {
      mockEnabledAnalyticsStorage()
      const { captureDifficultWordsLevelEventInBackground } = createAnalytics()

      for (const event of [
        shown("tlh"),
        { event: "difficult_words_level_picked", properties: {} },
        { event: "difficult_words_level_dismissed", properties: { lang: "en" } },
        { event: "difficult_words_level_dismissed", properties: { lang: "en", method: "escape" } },
        { event: "difficult_words_level_changed", properties: { lang: "en" } },
      ]) {
        await captureDifficultWordsLevelEventInBackground(event as never)
      }

      expect(posthogCaptureMock).not.toHaveBeenCalled()
    })

    it("sends each once a Shanghai day for a language, apart from feature_used", async () => {
      mockEnabledAnalyticsStorage()
      const { cache } = createMemoryFeatureUsageCache()
      let now = new Date("2026-12-23T03:00:00.000Z")
      const {
        captureDifficultWordsLevelEventInBackground: captureLevel,
        captureFeatureUsedEventInBackground,
      } = createAnalytics({ featureUsageCache: cache, getCurrentDate: () => now })
      const picked = {
        event: "difficult_words_level_picked",
        properties: { lang: "en" },
      } as const
      const switchedOn: FeatureUsedEventProperties = {
        feature: "difficult_words",
        surface: "popup",
        outcome: "success",
        latency_ms: 0,
        provider: "unknown",
        backend_kind: "unknown",
        target_language: "zh-Hans",
      }
      const sent = () =>
        posthogCaptureMock.mock.calls.splice(0).map(([event, properties]) => {
          return [event, (properties as { lang?: string }).lang]
        })

      // Two pages with the picker up, loading together.
      await Promise.all([captureLevel(shown("en")), captureLevel(shown("en"))])
      await captureLevel(shown("ja"))
      await captureLevel(picked)
      await captureFeatureUsedEventInBackground(switchedOn)
      await captureFeatureUsedEventInBackground(switchedOn)
      expect(sent()).toEqual([
        ["difficult_words_level_shown", "en"],
        ["difficult_words_level_shown", "ja"],
        ["difficult_words_level_picked", "en"],
        ["feature_used", undefined],
      ])

      now = new Date("2026-12-24T03:00:00.000Z")
      await captureLevel(shown("en"))
      await captureFeatureUsedEventInBackground(switchedOn)
      expect(sent()).toEqual([
        ["difficult_words_level_shown", "en"],
        ["feature_used", undefined],
      ])
    })

    it("counts not learning a language apart from closing its picker the same day", async () => {
      mockEnabledAnalyticsStorage()
      const { cache } = createMemoryFeatureUsageCache()
      const { captureDifficultWordsLevelEventInBackground } = createAnalytics({
        featureUsageCache: cache,
      })

      for (const method of ["close", "scan_off", "not_learning", "not_learning"] as const) {
        await captureDifficultWordsLevelEventInBackground({
          event: "difficult_words_level_dismissed",
          properties: { lang: "es", method },
        })
      }

      expect(posthogCaptureMock.mock.calls).toEqual([
        ["difficult_words_level_dismissed", { lang: "es", method: "close" }],
        ["difficult_words_level_dismissed", { lang: "es", method: "not_learning" }],
      ])
    })

    it("sends none with analytics off", async () => {
      storageGetItemMock.mockImplementation(async (key: string) =>
        key === "local:analyticsEnabled" ? false : undefined,
      )
      const { cache } = createMemoryFeatureUsageCache()
      const { captureDifficultWordsLevelEventInBackground } = createAnalytics({
        featureUsageCache: cache,
      })

      await captureDifficultWordsLevelEventInBackground(shown("en"))

      expect(posthogCaptureMock).not.toHaveBeenCalled()
      expect(cache.setLastReportedDay).not.toHaveBeenCalled()
    })
  })

  describe("an experiment's exposure", () => {
    const exposed: ExperimentExposedEvent = {
      event: "experiment_exposed",
      properties: {
        experiment: "popup-mode-switch",
        variant: "test",
        "$feature/popup-mode-switch": "test",
      },
    }

    it("reaches PostHog with the arm where its experiments look for it", async () => {
      mockEnabledAnalyticsStorage()
      const { captureExperimentExposedInBackground } = createAnalytics()

      await expect(captureExperimentExposedInBackground(exposed)).resolves.toBe(true)

      const [event, properties] = posthogCaptureMock.mock.calls.at(-1) as [string, object]
      const sent = filterAnalyticsCaptureResult({ event, properties } as unknown as CaptureResult)
      expect(sent).toEqual(exposed)
    })

    it("says that it did not go out with analytics off", async () => {
      storageGetItemMock.mockImplementation(async (key: string) =>
        key === "local:analyticsEnabled" ? false : undefined,
      )
      const { captureExperimentExposedInBackground } = createAnalytics()

      await expect(captureExperimentExposedInBackground(exposed)).resolves.toBe(false)
      expect(posthogCaptureMock).not.toHaveBeenCalled()
    })
  })

  describe("switches of the translation mode", () => {
    const switched = (translation_mode: "bilingual" | "translationOnly") =>
      ({
        event: "translation_mode_changed",
        properties: { translation_mode, surface: "popup" },
      }) as const

    it("sends one a day for each mode, apart from feature_used", async () => {
      mockEnabledAnalyticsStorage()
      const { cache } = createMemoryFeatureUsageCache()
      let now = new Date("2027-01-10T03:00:00.000Z")
      const {
        captureTranslationModeChangedInBackground: captureSwitch,
        captureFeatureUsedEventInBackground,
      } = createAnalytics({ featureUsageCache: cache, getCurrentDate: () => now })
      const translated: FeatureUsedEventProperties = {
        feature: "page_translation",
        surface: "popup",
        outcome: "success",
        latency_ms: 100,
        ...PAGE_EVENT_FIELDS,
      }
      const sent = () =>
        posthogCaptureMock.mock.calls.splice(0).map(([event, properties]) => {
          return [event, (properties as { translation_mode?: string }).translation_mode]
        })

      await captureSwitch(switched("translationOnly"))
      await captureSwitch(switched("bilingual"))
      await captureSwitch(switched("translationOnly"))
      await captureFeatureUsedEventInBackground(translated)
      expect(sent()).toEqual([
        ["translation_mode_changed", "translationOnly"],
        ["translation_mode_changed", "bilingual"],
        ["feature_used", "bilingual"],
      ])

      now = new Date("2027-01-11T03:00:00.000Z")
      await captureSwitch(switched("translationOnly"))
      expect(sent()).toEqual([["translation_mode_changed", "translationOnly"]])
    })

    it("drops one with a mode or a surface it doesn't know, and any other property", async () => {
      mockEnabledAnalyticsStorage()
      const { captureTranslationModeChangedInBackground } = createAnalytics()
      const { event, properties } = switched("translationOnly")

      for (const candidate of [
        { ...properties, translation_mode: "sideBySide" },
        { ...properties, surface: "side_panel" },
        { ...properties, site_domain: "example.com" },
      ]) {
        await captureTranslationModeChangedInBackground({ event, properties: candidate } as never)
      }

      expect(posthogCaptureMock.mock.calls).toEqual([[event, properties]])
    })

    it("sends none with analytics off", async () => {
      storageGetItemMock.mockImplementation(async (key: string) =>
        key === "local:analyticsEnabled" ? false : undefined,
      )
      const { cache } = createMemoryFeatureUsageCache()
      const { captureTranslationModeChangedInBackground } = createAnalytics({
        featureUsageCache: cache,
      })

      await captureTranslationModeChangedInBackground(switched("translationOnly"))

      expect(posthogCaptureMock).not.toHaveBeenCalled()
      expect(cache.setLastReportedDay).not.toHaveBeenCalled()
    })
  })

  it("drops a malformed Built-in AI prompt event and any property it does not define", async () => {
    mockEnabledAnalyticsStorage()
    const { captureBuiltInAiPromptEventInBackground } = createAnalytics()

    await captureBuiltInAiPromptEventInBackground({
      event: "built_in_ai_prompt_shown",
      properties: {
        feature: "page_translation",
        kind: "log_in",
        presentation: "banner",
        trigger: "user",
      },
    } as never)
    await captureBuiltInAiPromptEventInBackground({
      event: "built_in_ai_prompt_action",
      properties: {
        feature: "page_translation",
        kind: "upgrade",
        presentation: "toast",
        trigger: "auto",
        action: "upgrade",
        url: "x",
      },
    } as never)
    // An action from a content script that predates presentation and trigger.
    await captureBuiltInAiPromptEventInBackground({
      event: "built_in_ai_prompt_action",
      properties: { feature: "page_translation", kind: "upgrade", action: "dismissed" },
    } as never)

    expect(posthogCaptureMock.mock.calls).toEqual([
      [
        "built_in_ai_prompt_action",
        {
          feature: "page_translation",
          kind: "upgrade",
          presentation: "toast",
          trigger: "auto",
          action: "upgrade",
        },
      ],
    ])
    expect(loggerWarnMock).toHaveBeenCalledTimes(2)
    expect(loggerWarnMock).toHaveBeenCalledWith("Dropped an incomplete Built-in AI prompt event")
  })

  it("keeps the quota-wall experiment's variant, and drops an event with one it doesn't know", async () => {
    mockEnabledAnalyticsStorage()
    const { captureBuiltInAiPromptEventInBackground } = createAnalytics()

    const shown = {
      event: "built_in_ai_prompt_shown",
      properties: {
        feature: "page_translation",
        kind: "upgrade",
        presentation: "dialog",
        trigger: "auto",
        variant: "checkout",
      },
    } as const
    const action = {
      event: "built_in_ai_prompt_action",
      properties: { ...shown.properties, variant: "upgrade_first", action: "upgrade" },
    } as const
    await captureBuiltInAiPromptEventInBackground(shown)
    await captureBuiltInAiPromptEventInBackground(action)
    await captureBuiltInAiPromptEventInBackground({
      event: "built_in_ai_prompt_shown",
      properties: { ...shown.properties, variant: "price_on_button" },
    } as never)

    expect(posthogCaptureMock.mock.calls).toEqual([
      ["built_in_ai_prompt_shown", shown.properties],
      ["built_in_ai_prompt_action", action.properties],
    ])
    expect(loggerWarnMock).toHaveBeenCalledWith("Dropped an incomplete Built-in AI prompt event")
  })

  it("keeps a prompt's credit pack flag and its purchase, and leaves off a flag that isn't true", async () => {
    mockEnabledAnalyticsStorage()
    const { captureBuiltInAiPromptEventInBackground } = createAnalytics()

    const shown = {
      event: "built_in_ai_prompt_shown",
      properties: {
        feature: "page_translation",
        kind: "upgrade",
        presentation: "dialog",
        trigger: "user",
        credit_pack: true,
      },
    } as const
    const action = {
      event: "built_in_ai_prompt_action",
      properties: { ...shown.properties, action: "buy_credit_pack" },
    } as const
    await captureBuiltInAiPromptEventInBackground(shown)
    await captureBuiltInAiPromptEventInBackground(action)
    await captureBuiltInAiPromptEventInBackground({
      event: "built_in_ai_prompt_shown",
      properties: { ...shown.properties, credit_pack: "yes" },
    } as never)

    const { credit_pack: _, ...withoutFlag } = shown.properties
    expect(posthogCaptureMock.mock.calls).toEqual([
      ["built_in_ai_prompt_shown", shown.properties],
      ["built_in_ai_prompt_action", action.properties],
      ["built_in_ai_prompt_shown", withoutFlag],
    ])
  })

  it("does not record Built-in AI prompts when analytics is disabled", async () => {
    storageGetItemMock.mockResolvedValue(false)

    const { captureBuiltInAiPromptEventInBackground } = createAnalytics()
    await captureBuiltInAiPromptEventInBackground({
      event: "built_in_ai_prompt_action",
      properties: {
        feature: "page_translation",
        kind: "upgrade",
        presentation: "dialog",
        trigger: "user",
        action: "dismissed",
      },
    })

    expect(posthogInitMock).not.toHaveBeenCalled()
    expect(posthogCaptureMock).not.toHaveBeenCalled()
  })

  it("records every site intro event with the sender tab's site, unthrottled", async () => {
    mockEnabledAnalyticsStorage()
    const { cache } = createMemoryFeatureUsageCache()
    const { captureSiteIntroEventInBackground } = createAnalytics({ featureUsageCache: cache })
    const tab = { id: 7, url: "https://arxiv.org/abs/1706.03762?context=cs" }

    const properties = { intro_id: "paper", show_count: 1 } as const
    await captureSiteIntroEventInBackground({ event: "site_intro_shown", properties }, tab)
    await captureSiteIntroEventInBackground(
      { event: "site_intro_dismissed", properties: { ...properties, method: "never" } },
      tab,
    )
    // A tab without an http(s) page adds no site.
    await captureSiteIntroEventInBackground({ event: "site_intro_clicked", properties })

    expect(posthogCaptureMock.mock.calls).toEqual([
      ["site_intro_shown", { intro_id: "paper", show_count: 1, site_domain: "arxiv.org" }],
      [
        "site_intro_dismissed",
        { intro_id: "paper", show_count: 1, method: "never", site_domain: "arxiv.org" },
      ],
      ["site_intro_clicked", { intro_id: "paper", show_count: 1 }],
    ])
    expect(cache.getLastReportedDay).not.toHaveBeenCalled()
  })

  it("does not record site intro events when analytics is disabled", async () => {
    storageGetItemMock.mockResolvedValue(false)

    const { captureSiteIntroEventInBackground } = createAnalytics()
    await captureSiteIntroEventInBackground(
      { event: "site_intro_shown", properties: { intro_id: "mcp", show_count: 2 } },
      { id: 1, url: "https://chatgpt.com/" },
    )

    expect(posthogInitMock).not.toHaveBeenCalled()
    expect(posthogCaptureMock).not.toHaveBeenCalled()
  })

  it("does not write feature cache state when analytics is disabled", async () => {
    storageGetItemMock.mockResolvedValueOnce(false)
    const { cache } = createMemoryFeatureUsageCache()
    const { captureFeatureUsedEventInBackground } = createAnalytics({
      featureUsageCache: cache,
    })

    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    })

    expect(cache.getLastReportedDay).not.toHaveBeenCalled()
    expect(cache.setLastReportedDay).not.toHaveBeenCalled()
  })

  it("uses the runtime default when the preference has not been stored yet", async () => {
    storageGetItemMock.mockResolvedValueOnce(undefined)

    const { captureFeatureUsedEventInBackground } = createAnalytics({
      defaultAnalyticsEnabled: false,
    })
    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    })

    expect(posthogInitMock).not.toHaveBeenCalled()
    expect(posthogCaptureMock).not.toHaveBeenCalled()
  })

  it("creates and persists a new anonymous distinct ID when one does not exist", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce(null)

    const { captureFeatureUsedEventInBackground } = createAnalytics()
    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    })

    expect(storageSetItemMock).toHaveBeenCalledWith(
      "local:analyticsInstallId",
      "generated-install-id",
    )
  })

  it("uses the dev default test UUID when no explicit override is configured", () => {
    expect(resolveDistinctIdOverride("   ", true)).toBe("00000000-0000-0000-0000-000000000001")
  })

  it("prefers an explicit test UUID over the dev default", () => {
    expect(resolveDistinctIdOverride("11111111-1111-1111-1111-111111111111", true)).toBe(
      "11111111-1111-1111-1111-111111111111",
    )
  })

  it("falls back to undefined outside dev mode when no override is configured", () => {
    expect(resolveDistinctIdOverride("   ", false)).toBeUndefined()
  })

  it("uses the test UUID override without touching install ID storage", async () => {
    storageGetItemMock.mockResolvedValueOnce(true)

    const { captureFeatureUsedEventInBackground } = createAnalytics({
      distinctIdOverride: "00000000-0000-0000-0000-000000000001",
    })
    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    })

    expect(posthogInitMock).toHaveBeenCalledWith(
      "phc_test",
      expect.objectContaining({
        bootstrap: {
          distinctID: "00000000-0000-0000-0000-000000000001",
        },
      }),
    )
    expect(storageSetItemMock).not.toHaveBeenCalled()
  })

  it("treats blank distinct ID overrides as unset", async () => {
    storageGetItemMock.mockResolvedValueOnce(true).mockResolvedValueOnce("install-123")

    const { captureFeatureUsedEventInBackground } = createAnalytics({
      distinctIdOverride: "   ",
    })
    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "success",
      latency_ms: 100,
      ...PAGE_EVENT_FIELDS,
    })

    expect(posthogInitMock).toHaveBeenCalledWith(
      "phc_test",
      expect.objectContaining({
        bootstrap: {
          distinctID: "install-123",
        },
      }),
    )
    expect(storageSetItemMock).not.toHaveBeenCalled()
  })

  it("warns and no-ops when PostHog env configuration is missing", async () => {
    storageGetItemMock.mockResolvedValueOnce(true)
    const { cache } = createMemoryFeatureUsageCache()

    const { captureFeatureUsedEventInBackground } = createAnalytics({
      apiHost: undefined,
      apiKey: undefined,
      featureUsageCache: cache,
    })
    await captureFeatureUsedEventInBackground({
      feature: "page_translation",
      surface: "popup",
      outcome: "failure",
      latency_ms: 42,
      ...PAGE_EVENT_FIELDS,
    })

    expect(posthogInitMock).not.toHaveBeenCalled()
    expect(posthogCaptureMock).not.toHaveBeenCalled()
    expect(cache.setLastReportedDay).not.toHaveBeenCalled()
    expect(loggerWarnMock).toHaveBeenCalledOnce()
  })

  it("keeps new safe business properties and coarse runtime information by default", () => {
    const filtered = filterAnalyticsCaptureResult({
      event: "feature_used",
      properties: {
        token: "phc_test",
        distinct_id: "install-123",
        feature: "custom_ai_action",
        surface: "context_menu",
        outcome: "success",
        latency_ms: 250,
        ...DEFAULT_FEATURE_PROVIDER,
        new_safe_business_field: "automatically-kept",
        action_id: "dictionary",
        action_name: "Dictionary",
        target_language: "zh-Hans",
        $browser: "Chrome",
        $browser_version: "145.0.0.0",
        $os: "Mac OS X",
        $os_version: "15.5",
        $device_type: "Desktop",
        $timezone: "America/Vancouver",
        $timezone_offset: 420,
        $browser_language: "en-US",
        $insert_id: "insert-123",
        $time: 1234,
        $lib: "web",
        $lib_version: "1.360.2",
        $process_person_profile: false,
        extension_version: "1.0.0",
      },
      timestamp: new Date("2026-03-16T19:02:43.960Z"),
      uuid: "test-uuid",
    }).properties

    expect(filtered).toEqual({
      token: "phc_test",
      distinct_id: "install-123",
      feature: "custom_ai_action",
      surface: "context_menu",
      outcome: "success",
      latency_ms: 250,
      ...DEFAULT_FEATURE_PROVIDER,
      new_safe_business_field: "automatically-kept",
      action_id: "dictionary",
      action_name: "Dictionary",
      target_language: "zh-Hans",
      $browser: "Chrome",
      $browser_version: "145.0.0.0",
      $os: "Mac OS X",
      $os_version: "15.5",
      $device_type: "Desktop",
      $timezone: "America/Vancouver",
      $timezone_offset: 420,
      $browser_language: "en-US",
      $insert_id: "insert-123",
      $time: 1234,
      $lib: "web",
      $lib_version: "1.360.2",
      $process_person_profile: false,
      extension_version: "1.0.0",
    })
  })

  it("recursively removes sensitive, identifying, page, and SDK-internal properties", () => {
    const captureResult = {
      event: "feature_used",
      properties: {
        token: "phc_root_token_must_survive",
        distinct_id: "install-123",
        provider: "openai",
        backend_kind: "llm",
        $current_url: "https://private.example/path",
        page_url: "https://private.example/another-path",
        href: "https://private.example/link",
        $host: "private.example",
        $pathname: "/path",
        $referrer: "https://referrer.example",
        title: "Private page title",
        $raw_user_agent: "full user agent",
        $device: "Exact hardware model",
        $screen_width: 3_456,
        $viewport_height: 1_234,
        $device_id: "device-id",
        $session_id: "session-id",
        $window_id: "window-id",
        $pageview_id: "pageview-id",
        $initial_current_url: "https://private.example/initial",
        $prev_pageview_pathname: "/previous-private-path",
        $sdk_debug_retry_queue: ["debug"],
        $config_defaults: "2025-11-30",
        $lib_custom_api_host: "https://analytics.example",
        $active_feature_flags: ["flag-a"],
        $enabled_feature_flags: ["flag-a"],
        $feature_flag_payload: { private: true },
        model: "private-model",
        model_name: "another-private-model",
        prompt: "private prompt",
        system_prompt: "private system prompt",
        provider_options: { private: true },
        nested: {
          safe_nested_business_field: true,
          api_key: "secret-key",
          access_token: "secret-token",
          headers: { authorization: "Bearer secret" },
          rows: [
            {
              variant: "control",
              selection: "private selected text",
            },
          ],
        },
        $set: {
          safe_set_property: "kept",
          content: "private content",
        },
        $set_once: {
          safe_set_once_property: "kept",
          password: "private password",
        },
      },
      $set: {
        safe_top_level_set: "kept",
        base_url: "https://private-provider.example",
      },
      $set_once: {
        safe_top_level_set_once: "kept",
        instructions: "private instructions",
      },
      timestamp: new Date("2026-03-16T19:02:43.960Z"),
      uuid: "test-uuid",
    } as unknown as CaptureResult

    const filtered = filterAnalyticsCaptureResult(captureResult) as CaptureResult & {
      $set?: Record<string, unknown>
      $set_once?: Record<string, unknown>
    }

    expect(filtered.properties).toEqual({
      token: "phc_root_token_must_survive",
      distinct_id: "install-123",
      provider: "openai",
      backend_kind: "llm",
      nested: {
        safe_nested_business_field: true,
        rows: [{ variant: "control" }],
      },
      $set: { safe_set_property: "kept" },
      $set_once: { safe_set_once_property: "kept" },
    })
    expect(filtered.$set).toEqual({ safe_top_level_set: "kept" })
    expect(filtered.$set_once).toEqual({ safe_top_level_set_once: "kept" })
  })
})
