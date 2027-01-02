import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { startFeatureAttempt } from "@/utils/analytics"
import {
  NAVIGATION_HANDLER_DELAY,
  SUBTITLES_SOURCE,
  TRANSLATE_BUTTON_CONTAINER_ID,
} from "@/utils/constants/subtitles"
import {
  NoSubtitlesError,
  OverlaySubtitlesError,
  SubtitlesError,
  SubtitlesTimeoutError,
  ToastSubtitlesError,
  VideoNotFoundError,
} from "@/utils/subtitles/errors"
import {
  adPlayingAtom,
  currentTimeMsAtom,
  sourceTrackAtom,
  subtitlesSidebarOpenAtom,
  subtitlesSourceAtom,
  subtitlesStore,
  translatedTrackAtom,
} from "../atoms"
import { wordLookupAtom } from "../learning/atoms"
import { TranslationCoordinator } from "../translation-coordinator"
import { UniversalVideoAdapter } from "../universal-adapter"

const mocks = vi.hoisted(() => ({
  getLocalConfig: vi.fn<(...args: any[]) => any>(),
  buildSubtitlesSummaryContextHash: vi.fn<(...args: any[]) => any>(() => null),
  fetchSubtitlesSummary: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
  translateSubtitles: vi.fn<(...args: any[]) => any>(),
  resolveSubtitlesProvider: vi.fn<(...args: any[]) => any>(),
  showSubtitlesErrorToast: vi.fn<(...args: any[]) => any>(),
  showAiSubtitlesWallToast: vi.fn<(...args: any[]) => any>(),
  showAiSubtitlesPlayerToast: vi.fn<(...args: any[]) => any>(),
  waitForElement: vi.fn<(...args: any[]) => any>(),
  addToast: vi.fn<(...args: any[]) => any>(),
  removeReactShadowHost: vi.fn<(...args: any[]) => any>(),
  sendMessage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/message", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/message")>()),
  sendMessage: mocks.sendMessage,
}))

vi.mock("@/utils/dom/wait-for-element", () => ({ waitForElement: mocks.waitForElement }))
vi.mock("@/components/ui/base-ui/toast", () => ({ toastManager: { add: mocks.addToast } }))
vi.mock("@/utils/react-shadow-host/create-shadow-host", () => ({
  removeReactShadowHost: mocks.removeReactShadowHost,
}))

vi.mock("@/utils/subtitles/toast", () => ({
  showSubtitlesErrorToast: mocks.showSubtitlesErrorToast,
  showAiSubtitlesWallToast: mocks.showAiSubtitlesWallToast,
  showAiSubtitlesPlayerToast: mocks.showAiSubtitlesPlayerToast,
}))

vi.mock("@/utils/subtitles/ai/access-guard", () => ({
  ensureAiSubtitlesAccess: async () => true,
}))

vi.mock("@/utils/config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/config/storage")>()
  return {
    ...actual,
    getLocalConfig: mocks.getLocalConfig,
  }
})

vi.mock("@/utils/subtitles/processor/translator", () => ({
  buildSubtitlesSummaryContextHash: mocks.buildSubtitlesSummaryContextHash,
  resolveSubtitlesProvider: mocks.resolveSubtitlesProvider,
  fetchSubtitlesSummary: mocks.fetchSubtitlesSummary,
  getSubtitlesPassLimits: () => ({ maxItemsPerBatch: 5, maxCharactersPerBatch: Infinity }),
  shouldUseMachinePlaceholder: () => false,
  translateSubtitles: mocks.translateSubtitles,
}))

const CONFIG_WITH_TARGET_LANGUAGE = {
  language: { targetCode: "zh-CN" },
  providersConfig: [],
  videoSubtitles: { aiSegmentation: false, providerId: null },
}

const ANALYTICS_CONTEXT = {
  feature: "video_subtitles",
  surface: "video_subtitles_auto",
  startedAt: 0,
} as const

function featureUsedEvents() {
  return mocks.sendMessage.mock.calls
    .filter(([type]) => type === "trackFeatureUsedEvent")
    .map(([, event]) => event)
}

function createAdapter(fetchResult: Array<{ text: string; start: number; end: number }>) {
  const subtitlesFetcher = {
    fetch: vi.fn<(...args: any[]) => any>().mockResolvedValue(fetchResult),
    cleanup: vi.fn<(...args: any[]) => any>(),
    shouldUseSameTrack: vi.fn<(...args: any[]) => any>().mockResolvedValue(false),
    getSourceLanguage: () => "en",
    hasAvailableSubtitles: vi.fn<(...args: any[]) => any>().mockResolvedValue(true),
  }

  const adapter = new UniversalVideoAdapter({
    config: {
      platform: "youtube",
      selectors: {
        video: "video",
        playerContainer: ".player",
        controlsBar: ".controls",
        nativeSubtitles: ".native-subtitles",
      },
      events: {},
    },
    fetchers: {
      native: () => subtitlesFetcher,
    },
  })

  return { adapter, subtitlesFetcher }
}

function attachScheduler(adapter: UniversalVideoAdapter, active: boolean, currentTime = 0) {
  const subtitlesScheduler = {
    isActive: vi.fn<(...args: any[]) => any>(() => active),
    reset: vi.fn<(...args: any[]) => any>(),
    stop: vi.fn<(...args: any[]) => any>(),
    setState: vi.fn<(...args: any[]) => any>(),
    supplementSubtitles: vi.fn<(...args: any[]) => any>(),
    reconcileTranslatedCuesAfterRecut: vi.fn<(...args: any[]) => any>(),
    resyncFromVideo: vi.fn<(...args: any[]) => any>(),
    getVideoElement: vi.fn<(...args: any[]) => any>(() => ({ currentTime })),
    getState: vi.fn<(...args: any[]) => any>(() => "idle"),
  }

  ;(adapter as any).player.subtitlesScheduler = subtitlesScheduler
  return subtitlesScheduler
}

function attachStartableScheduler(adapter: UniversalVideoAdapter) {
  return Object.assign(attachScheduler(adapter, true), {
    start: vi.fn<(...args: any[]) => any>(),
    show: vi.fn<(...args: any[]) => any>(),
  })
}

function setAdPlaying(adapter: UniversalVideoAdapter, playing: boolean) {
  ;(adapter as any).config.isAdPlaying = () => playing
  ;(adapter as any).adWatch.observedAdPlayer = {} as HTMLElement
  ;(adapter as any).adWatch.syncAdPlayingState()
}

describe("universalVideoAdapter", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    subtitlesStore.set(sourceTrackAtom, [])
    subtitlesStore.set(translatedTrackAtom, [])
    subtitlesStore.set(currentTimeMsAtom, 0)
    subtitlesStore.set(subtitlesSidebarOpenAtom, false)
    vi.stubGlobal("document", {
      title: "Test video",
      querySelector: vi.fn<(...args: any[]) => any>(() => null),
      getElementById: vi.fn<(...args: any[]) => any>(() => null),
      addEventListener: vi.fn<(...args: any[]) => any>(),
    })
    mocks.getLocalConfig.mockResolvedValue({
      language: {},
      providersConfig: [],
      videoSubtitles: {
        aiSegmentation: false,
        providerId: null,
      },
    })
  })

  afterEach(() => {
    subtitlesStore.set(adPlayingAtom, false)
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("tracks ad state and resyncs subtitles when an ad ends", () => {
    const { adapter } = createAdapter([])
    const scheduler = attachScheduler(adapter, true)
    const requestTick = vi.fn<(...args: any[]) => any>()
    ;(adapter as any).session.translationCoordinator = { requestTick }

    let playing = true
    const player = {} as HTMLElement
    vi.stubGlobal("document", {
      title: "Test video",
      querySelector: vi.fn<(selector: string) => Element | null>(() => player),
    })
    ;(adapter as any).config.isAdPlaying = vi.fn<() => boolean>(() => playing)

    let observerCallback!: MutationCallback
    const observe = vi.fn<(...args: any[]) => any>()
    const disconnect = vi.fn<(...args: any[]) => any>()
    class FakeMutationObserver {
      constructor(callback: MutationCallback) {
        observerCallback = callback
      }

      observe = observe
      disconnect = disconnect
    }
    vi.stubGlobal("MutationObserver", FakeMutationObserver)

    ;(adapter as any).adWatch.setupAdObserver()

    expect(subtitlesStore.get(adPlayingAtom)).toBe(true)
    expect(observe).toHaveBeenCalledWith(player, {
      attributes: true,
      attributeFilter: ["class"],
    })

    playing = false
    observerCallback([], {} as MutationObserver)

    expect(subtitlesStore.get(adPlayingAtom)).toBe(false)
    expect(scheduler.resyncFromVideo).toHaveBeenCalledTimes(1)
    expect(requestTick).toHaveBeenCalledTimes(1)

    playing = true
    observerCallback([], {} as MutationObserver)
    ;(adapter as any).adWatch.teardownAdObserver()

    expect(disconnect).toHaveBeenCalledTimes(1)
    expect(subtitlesStore.get(adPlayingAtom)).toBe(false)
  })

  describe("a load that overlapped an ad", () => {
    function prepareLoads(adapter: UniversalVideoAdapter) {
      const scheduler = attachScheduler(adapter, true)
      ;(scheduler as any).start = vi.fn<(...args: any[]) => any>()
      ;(scheduler as any).show = vi.fn<(...args: any[]) => any>()
      ;(scheduler as any).hide = vi.fn<(...args: any[]) => any>()
      vi.spyOn((adapter as any).nativeCaptions, "hideNativeSubtitles").mockImplementation(() => {})
      vi.spyOn((adapter as any).session, "processTranslatedSubtitles").mockResolvedValue(undefined)
      return scheduler
    }

    const lookupFailure = () => new OverlaySubtitlesError("subtitles.errors.fetchSubTimeout")

    it("retries a load that failed during the ad once the ad ends", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      const scheduler = prepareLoads(adapter)
      subtitlesFetcher.fetch.mockRejectedValueOnce(lookupFailure())
      setAdPlaying(adapter, true)

      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)

      expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(1)
      expect(scheduler.setState).toHaveBeenCalledWith("error", {
        message: "subtitles.errors.fetchSubTimeout",
      })

      setAdPlaying(adapter, false)

      await vi.waitFor(() => expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(2))
      await vi.waitFor(() =>
        expect((adapter as any).session.processTranslatedSubtitles).toHaveBeenCalledTimes(1),
      )

      // The retry is spent: a later ad break has no failed load left to retry.
      const laterRetry = vi.spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      setAdPlaying(adapter, true)
      setAdPlaying(adapter, false)
      expect(laterRetry).not.toHaveBeenCalled()
    })

    it("retries right away when the ad ended before the load gave up", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      const scheduler = prepareLoads(adapter)
      let failLoad: (error: unknown) => void = () => {}
      subtitlesFetcher.fetch.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failLoad = reject
          }),
      )
      setAdPlaying(adapter, true)

      const firstLoad = (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(
        SUBTITLES_SOURCE.NATIVE,
      )
      await vi.waitFor(() => expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(1))
      setAdPlaying(adapter, false)
      failLoad(lookupFailure())
      await firstLoad

      await vi.waitFor(() => expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(2))
      expect(scheduler.setState).not.toHaveBeenCalledWith("error", expect.anything())
    })

    it("does not retry once subtitles were turned off during the ad", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      const scheduler = prepareLoads(adapter)
      subtitlesFetcher.fetch.mockRejectedValueOnce(lookupFailure())
      setAdPlaying(adapter, true)

      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)
      adapter.toggleSubtitlesManually(false)
      scheduler.isActive.mockReturnValue(false)
      const retry = vi.spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      setAdPlaying(adapter, false)

      expect(retry).not.toHaveBeenCalled()
      expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(1)
    })

    it("leaves a failure that no ad overlapped alone", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      prepareLoads(adapter)
      subtitlesFetcher.fetch.mockRejectedValueOnce(lookupFailure())

      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)
      const retry = vi.spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      setAdPlaying(adapter, true)
      setAdPlaying(adapter, false)

      expect(retry).not.toHaveBeenCalled()
      expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(1)
    })

    // The captions loaded fine; whatever broke afterwards was not the ad's doing.
    it("does not retry a failure after the captions loaded", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      const scheduler = prepareLoads(adapter)
      vi.mocked((adapter as any).session.processTranslatedSubtitles).mockRejectedValueOnce(
        new OverlaySubtitlesError("provider rejected"),
      )
      setAdPlaying(adapter, true)

      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)
      const retry = vi.spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      setAdPlaying(adapter, false)

      expect(retry).not.toHaveBeenCalled()
      expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(1)
      expect(scheduler.setState).toHaveBeenCalledWith("error", { message: "provider rejected" })
    })

    it("keeps the current load's retry when an older load fails after it", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      prepareLoads(adapter)
      let failOlderLoad: (error: unknown) => void = () => {}
      subtitlesFetcher.fetch
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              failOlderLoad = reject
            }),
        )
        .mockRejectedValueOnce(lookupFailure())
      setAdPlaying(adapter, true)

      const olderLoad = (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(
        SUBTITLES_SOURCE.NATIVE,
      )
      await vi.waitFor(() => expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(1))
      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)
      failOlderLoad(lookupFailure())
      await olderLoad
      setAdPlaying(adapter, false)

      await vi.waitFor(() => expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(3))
    })

    async function failDuringAd(adapter: UniversalVideoAdapter, fetch: any) {
      mocks.getLocalConfig.mockResolvedValue(CONFIG_WITH_TARGET_LANGUAGE)
      fetch.mockRejectedValueOnce(new SubtitlesTimeoutError())
      setAdPlaying(adapter, true)
      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE, {
        attempt: startFeatureAttempt(ANALYTICS_CONTEXT),
      })
    }

    it("reports how the retry went, timed from the retry, not the failure during the ad", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      prepareLoads(adapter)
      await failDuringAd(adapter, subtitlesFetcher.fetch)
      expect(featureUsedEvents()).toEqual([])

      setAdPlaying(adapter, false)

      await vi.waitFor(() =>
        expect(featureUsedEvents()).toEqual([
          expect.objectContaining({
            feature: "video_subtitles",
            surface: ANALYTICS_CONTEXT.surface,
            outcome: "success",
          }),
        ]),
      )
      // Timed from the start, at 0, the latency would be the whole epoch.
      expect(featureUsedEvents()[0].latency_ms).toBeLessThan(60_000)
    })

    it("keeps the start's report when a track change fails again during the same ad", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      prepareLoads(adapter)
      await failDuringAd(adapter, subtitlesFetcher.fetch)
      subtitlesFetcher.fetch.mockRejectedValueOnce(new SubtitlesTimeoutError())

      await (adapter as any).starter.startTranslation()
      setAdPlaying(adapter, false)

      await vi.waitFor(() =>
        expect(featureUsedEvents()).toEqual([
          expect.objectContaining({ surface: ANALYTICS_CONTEXT.surface, outcome: "success" }),
        ]),
      )
    })

    it("reports the failure the reader saw when subtitles are turned off before the ad ends", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      const scheduler = prepareLoads(adapter)
      await failDuringAd(adapter, subtitlesFetcher.fetch)

      adapter.toggleSubtitlesManually(false)
      scheduler.isActive.mockReturnValue(false)
      setAdPlaying(adapter, false)

      expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(1)
      expect(featureUsedEvents()).toEqual([
        expect.objectContaining({ outcome: "failure", failure_reason: "timeout" }),
      ])
    })

    it("reports the failure the reader saw when they leave the video during the ad", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      prepareLoads(adapter)
      await failDuringAd(adapter, subtitlesFetcher.fetch)

      adapter.notifyLeave()

      expect(featureUsedEvents()).toEqual([
        expect.objectContaining({ outcome: "failure", failure_reason: "timeout" }),
      ])
    })

    it("reports a track reload that succeeds during the same ad, not the failure before it", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      prepareLoads(adapter)
      await failDuringAd(adapter, subtitlesFetcher.fetch)

      await (adapter as any).starter.startTranslation()
      adapter.notifyLeave()

      expect(featureUsedEvents()).toEqual([
        expect.objectContaining({ surface: ANALYTICS_CONTEXT.surface, outcome: "success" }),
      ])
    })

    it.each([
      [
        "turned off",
        (adapter: UniversalVideoAdapter, scheduler: any) => {
          adapter.toggleSubtitlesManually(false)
          scheduler.isActive.mockReturnValue(false)
        },
      ],
      ["left", (adapter: UniversalVideoAdapter) => adapter.notifyLeave()],
    ])(
      "reports the failure the reader saw when the retry is %s while it loads",
      async (_scenario, cancel) => {
        const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
        const scheduler = prepareLoads(adapter)
        await failDuringAd(adapter, subtitlesFetcher.fetch)
        let failRetry: (error: unknown) => void = () => {}
        subtitlesFetcher.fetch.mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              failRetry = reject
            }),
        )

        setAdPlaying(adapter, false)
        await vi.waitFor(() => expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(2))
        cancel(adapter, scheduler)
        failRetry(new SubtitlesTimeoutError())

        await vi.waitFor(() =>
          expect(featureUsedEvents()).toEqual([
            expect.objectContaining({ outcome: "failure", failure_reason: "timeout" }),
          ]),
        )
      },
    )
  })

  describe("the video_subtitles outcome", () => {
    async function startWith(adapter: UniversalVideoAdapter) {
      attachStartableScheduler(adapter)
      vi.spyOn((adapter as any).nativeCaptions, "hideNativeSubtitles").mockImplementation(() => {})
      mocks.getLocalConfig.mockResolvedValue(CONFIG_WITH_TARGET_LANGUAGE)
      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE, {
        attempt: startFeatureAttempt(ANALYTICS_CONTEXT),
      })
    }

    it("reports why the captions could not be loaded", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([])
      subtitlesFetcher.fetch.mockRejectedValueOnce(new SubtitlesTimeoutError())

      await startWith(adapter)

      expect(featureUsedEvents()).toEqual([
        expect.objectContaining({ outcome: "failure", failure_reason: "timeout" }),
      ])
    })

    it("reports nothing for a start a navigation superseded", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      let videoId = "first"
      ;(adapter as any).config.getVideoId = () => videoId
      subtitlesFetcher.fetch.mockImplementationOnce(async () => {
        videoId = "second"
        throw new SubtitlesTimeoutError()
      })

      await startWith(adapter)

      expect(featureUsedEvents()).toEqual([])
    })

    it("reports nothing for a start the reader turned off while it loaded", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      subtitlesFetcher.fetch.mockImplementationOnce(async () => {
        const scheduler = (adapter as any).player.subtitlesScheduler
        scheduler.hide = vi.fn<() => void>(() => scheduler.isActive.mockReturnValue(false))
        adapter.toggleSubtitlesManually(false)
        throw new SubtitlesTimeoutError()
      })

      await startWith(adapter)

      expect(featureUsedEvents()).toEqual([])
    })

    it("reports nothing for a start a newer one replaced", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      subtitlesFetcher.fetch.mockImplementationOnce(async () => {
        ;(adapter as any).lifecycle.switchGeneration.next()
        throw new SubtitlesTimeoutError()
      })

      await startWith(adapter)

      expect(featureUsedEvents()).toEqual([])
    })
  })

  it("shows a failed player lookup as itself rather than as a video without subtitles", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    subtitlesFetcher.hasAvailableSubtitles.mockRejectedValue(
      new OverlaySubtitlesError("subtitles.errors.fetchSubTimeout"),
    )
    const scheduler = attachScheduler(adapter, true)

    await expect((adapter as any).starter.startTranslation()).resolves.toBe(false)

    expect(subtitlesFetcher.fetch).not.toHaveBeenCalled()
    expect(scheduler.setState).toHaveBeenLastCalledWith("error", {
      message: "subtitles.errors.fetchSubTimeout",
    })
  })

  it("treats a lookup that failed after the video changed as superseded", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    let videoId = "first"
    ;(adapter as any).config.getVideoId = () => videoId
    subtitlesFetcher.hasAvailableSubtitles.mockImplementation(async () => {
      videoId = "second"
      throw new OverlaySubtitlesError("subtitles.errors.fetchSubTimeout")
    })

    await expect((adapter as any).sourceCache.getOrLoadSourceSubtitles()).rejects.toMatchObject({
      name: "AbortError",
    })
  })

  it("keeps raw source subtitles and rebuilds processed source subtitles", async () => {
    const subtitles = [
      { text: "I agree.", start: 0, end: 500 },
      { text: "It is true.", start: 500, end: 1000 },
      { text: "We can do this.", start: 1000, end: 1500 },
      { text: "Let's ship now.", start: 1500, end: 2000 },
    ]
    const { adapter } = createAdapter(subtitles)

    await (adapter as any).sourceCache.getOrLoadSourceSubtitles()

    expect((adapter as any).sourceCache.sourceSubtitles).toEqual(subtitles)
    expect((adapter as any).sourceCache.sourceProcessedSubtitles).toEqual([
      {
        text: "I agree. It is true. We can do this. Let's ship now.",
        start: 0,
        end: 2000,
      },
    ])
  })

  it("reloads subtitles when the source track changes while translation is enabled", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])

    const subtitlesScheduler = attachScheduler(adapter, true)

    const clearRuntimeSessionSpy = vi.spyOn((adapter as any).session, "clearRuntimeSession")
    const clearSourceCacheSpy = vi.spyOn((adapter as any).sourceCache, "clearSourceCache")
    const startTranslationSpy = vi
      .spyOn((adapter as any).starter, "startTranslation")
      .mockResolvedValue(undefined)

    await adapter.handleSourceTrackChanged()

    expect(subtitlesFetcher.shouldUseSameTrack).toHaveBeenCalledTimes(1)
    expect(clearRuntimeSessionSpy).toHaveBeenCalledTimes(1)
    expect(clearSourceCacheSpy).toHaveBeenCalledTimes(1)
    expect(subtitlesFetcher.cleanup).toHaveBeenCalledTimes(1)
    expect(subtitlesScheduler.reset).toHaveBeenCalledTimes(1)
    expect(subtitlesScheduler.setState).toHaveBeenCalledWith("loading")
    expect(startTranslationSpy).toHaveBeenCalledTimes(1)
  })

  it.each<{ reason: string; error: SubtitlesError }>([
    {
      reason: "a refusal",
      error: new ToastSubtitlesError("subtitles.errors.aiSubscriptionRequired"),
    },
    {
      reason: "a failure",
      error: new OverlaySubtitlesError("subtitles.errors.aiServiceUnavailable"),
    },
  ])(
    "returns to the site's subtitles when an AI track fails to reload with $reason, and tells why once",
    async ({ error }) => {
      const { adapter, subtitlesFetcher } = createAdapter([])
      ;(adapter as any).subtitlesSwitch.source = SUBTITLES_SOURCE.AI
      subtitlesFetcher.fetch.mockRejectedValue(error)
      let active = true
      const scheduler = Object.assign(attachScheduler(adapter, true), {
        hide: vi.fn<() => void>(() => {
          active = false
        }),
      })
      scheduler.isActive.mockImplementation(() => active)
      const showNativeSubtitles = vi
        .spyOn((adapter as any).nativeCaptions, "showNativeSubtitles")
        .mockImplementation(() => {})

      // Bilibili checks the track every second.
      await adapter.handleSourceTrackChanged()
      await adapter.handleSourceTrackChanged()

      expect(subtitlesFetcher.fetch).toHaveBeenCalledOnce()
      expect(scheduler.hide).toHaveBeenCalled()
      expect(mocks.showAiSubtitlesWallToast).toHaveBeenCalledOnce()
      expect(mocks.showAiSubtitlesWallToast).toHaveBeenCalledWith(error.message, undefined)
      expect(scheduler.setState).toHaveBeenLastCalledWith("idle")
      expect(scheduler.setState).not.toHaveBeenCalledWith("error", expect.anything())
      expect((adapter as any).subtitlesSwitch.source).toBe(SUBTITLES_SOURCE.NATIVE)
      expect(subtitlesStore.get(subtitlesSourceAtom)).toBe(SUBTITLES_SOURCE.NATIVE)
      expect(showNativeSubtitles).toHaveBeenCalled()
    },
  )

  it("hides native captions again after a track change cleaned the fetcher up", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    const hideNativeSubtitles = vi.fn<() => void>()
    Object.assign(subtitlesFetcher, { hideNativeSubtitles })
    attachScheduler(adapter, true)
    vi.spyOn((adapter as any).starter, "startTranslation").mockResolvedValue(true)

    await adapter.handleSourceTrackChanged()

    expect(hideNativeSubtitles.mock.invocationCallOrder[0]).toBeGreaterThan(
      subtitlesFetcher.cleanup.mock.invocationCallOrder[0]!,
    )
  })

  it("ignores source track changes when translation is disabled", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])

    attachScheduler(adapter, false)
    const startTranslationSpy = vi
      .spyOn((adapter as any).starter, "startTranslation")
      .mockResolvedValue(undefined)

    await adapter.handleSourceTrackChanged()

    expect(subtitlesFetcher.shouldUseSameTrack).not.toHaveBeenCalled()
    expect(startTranslationSpy).not.toHaveBeenCalled()
  })

  it("leaves a source track change to a navigation that has not reset yet", async () => {
    vi.useFakeTimers()
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, true)
    subtitlesStore.set(sourceTrackAtom, [{ text: "old", start: 0, end: 500 }])

    adapter.notifyNavigation()
    await adapter.handleSourceTrackChanged()

    expect(subtitlesFetcher.shouldUseSameTrack).not.toHaveBeenCalled()
    expect(subtitlesFetcher.fetch).not.toHaveBeenCalled()
  })

  describe("a caption track reported during an ad", () => {
    it("is checked once, when the ad is over", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      attachScheduler(adapter, true)
      subtitlesFetcher.shouldUseSameTrack.mockResolvedValue(true)
      setAdPlaying(adapter, true)

      // The ad's own track, then the video's again while the ad's class is still on the player.
      await adapter.handleSourceTrackChanged()
      await adapter.handleSourceTrackChanged()
      expect(subtitlesFetcher.shouldUseSameTrack).not.toHaveBeenCalled()

      setAdPlaying(adapter, false)
      expect(subtitlesFetcher.shouldUseSameTrack).toHaveBeenCalledOnce()

      setAdPlaying(adapter, true)
      setAdPlaying(adapter, false)
      expect(subtitlesFetcher.shouldUseSameTrack).toHaveBeenCalledOnce()
    })

    it("is not checked for a video the reader has gone to since", async () => {
      const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      attachScheduler(adapter, true)
      setAdPlaying(adapter, true)
      await adapter.handleSourceTrackChanged()

      ;(adapter as any).resetForNavigation()
      attachScheduler(adapter, true)
      setAdPlaying(adapter, true)
      setAdPlaying(adapter, false)

      expect(subtitlesFetcher.shouldUseSameTrack).not.toHaveBeenCalled()
    })
  })

  describe("a track check while a start is still loading", () => {
    function startWithConfigOnHold() {
      const created = createAdapter([{ text: "hello", start: 0, end: 500 }])
      attachStartableScheduler(created.adapter)
      vi.spyOn((created.adapter as any).nativeCaptions, "hideNativeSubtitles").mockImplementation(
        () => {},
      )
      const processSpy = vi
        .spyOn((created.adapter as any).session, "processTranslatedSubtitles")
        .mockResolvedValue(undefined)
      const config = mocks.getLocalConfig()
      const configRead = Promise.withResolvers<unknown>()
      mocks.getLocalConfig.mockReturnValueOnce(configRead.promise)
      const starting = (created.adapter as any).subtitlesSwitch.switchSubtitlesFetcher(
        SUBTITLES_SOURCE.NATIVE,
      )
      return { ...created, processSpy, releaseConfig: () => configRead.resolve(config), starting }
    }

    it("runs one session: it waits for the start, then finds the track it loaded", async () => {
      const { adapter, subtitlesFetcher, processSpy, releaseConfig, starting } =
        startWithConfigOnHold()
      // Before its load the fetcher has no track to call the same.
      subtitlesFetcher.shouldUseSameTrack.mockImplementation(
        async () => subtitlesFetcher.fetch.mock.calls.length > 0,
      )

      const checking = adapter.handleSourceTrackChanged()
      releaseConfig()
      await Promise.all([starting, checking])

      expect(processSpy).toHaveBeenCalledOnce()
    })

    it("still follows a track the site switched to after the start loaded", async () => {
      const { adapter, subtitlesFetcher, processSpy, releaseConfig, starting } =
        startWithConfigOnHold()

      const checking = adapter.handleSourceTrackChanged()
      releaseConfig()
      await Promise.all([starting, checking])

      expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(2)
      expect(processSpy).toHaveBeenCalledTimes(2)
    })
  })

  describe("a track check that something newer overtook", () => {
    function setUp() {
      const created = createAdapter([{ text: "hello", start: 0, end: 500 }])
      Object.assign(attachScheduler(created.adapter, true), {
        hide: vi.fn<(...args: any[]) => any>(),
      })
      return created
    }

    it.each([
      {
        what: "a navigation drops the start it waits on",
        overtake: (adapter: any) => adapter.resetForNavigation(),
      },
      { what: "the page leaves the player", overtake: (adapter: any) => adapter.notifyLeave() },
      {
        what: "the reader turns subtitles off",
        overtake: (adapter: any) => adapter.subtitlesSwitch.handleToggleSubtitles(false),
      },
    ])("lets the next check run once $what", ({ overtake }) => {
      const { adapter } = setUp()
      ;(adapter as any).subtitlesSwitch.pendingStart = new Promise(() => {})
      const refreshSpy = vi.spyOn((adapter as any).subtitlesSwitch, "refreshSourceTrackIfNeeded")

      void adapter.handleSourceTrackChanged()
      overtake(adapter)
      void adapter.handleSourceTrackChanged()

      expect(refreshSpy).toHaveBeenCalledTimes(2)
    })

    it("lets the next check run once a newer start replaces the one it waits on", async () => {
      const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
      attachStartableScheduler(adapter)
      vi.spyOn((adapter as any).nativeCaptions, "hideNativeSubtitles").mockImplementation(() => {})
      vi.spyOn((adapter as any).starter, "startTranslation").mockResolvedValue(true)
      ;(adapter as any).subtitlesSwitch.pendingStart = new Promise(() => {})
      const refreshSpy = vi.spyOn((adapter as any).subtitlesSwitch, "refreshSourceTrackIfNeeded")

      void adapter.handleSourceTrackChanged()
      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)
      void adapter.handleSourceTrackChanged()

      expect(refreshSpy).toHaveBeenCalledTimes(2)
    })

    it.each([
      {
        what: "a newer start began while it waited",
        succeeded: true,
        overtake: (adapter: any) => adapter.lifecycle.switchGeneration.next(),
      },
      {
        what: "the start it waited on fell back from AI subtitles",
        succeeded: false,
        overtake: (adapter: any) => adapter.subtitlesSwitch.revertToNativeSource(),
      },
    ])("stops when $what", async ({ succeeded, overtake }) => {
      const { adapter, subtitlesFetcher } = setUp()
      const start = Promise.withResolvers<boolean>()
      ;(adapter as any).subtitlesSwitch.pendingStart = start.promise

      const checking = adapter.handleSourceTrackChanged()
      overtake(adapter)
      ;(adapter as any).subtitlesSwitch.pendingStart = null
      start.resolve(succeeded)
      await checking

      expect(subtitlesFetcher.shouldUseSameTrack).not.toHaveBeenCalled()
    })

    it.each([
      {
        what: "a navigation reset came",
        overtake: (adapter: any) => adapter.lifecycle.switchGeneration.next(),
      },
      { what: "a navigation began", overtake: (adapter: any) => adapter.notifyNavigation() },
    ])("stops when $what while it asked about the track", async ({ overtake }) => {
      vi.useFakeTimers()
      const { adapter, subtitlesFetcher } = setUp()
      const sameTrack = Promise.withResolvers<boolean>()
      subtitlesFetcher.shouldUseSameTrack.mockReturnValueOnce(sameTrack.promise)
      const startSpy = vi.spyOn((adapter as any).starter, "startTranslation")

      const checking = adapter.handleSourceTrackChanged()
      await vi.waitFor(() => expect(subtitlesFetcher.shouldUseSameTrack).toHaveBeenCalled())
      overtake(adapter)
      sameTrack.resolve(false)
      await checking

      expect(startSpy).not.toHaveBeenCalled()
    })

    it("keeps the newer check when an overtaken one settles after it", async () => {
      const { adapter } = setUp()
      const oldStart = Promise.withResolvers<boolean>()
      ;(adapter as any).subtitlesSwitch.pendingStart = oldStart.promise
      const refreshSpy = vi.spyOn((adapter as any).subtitlesSwitch, "refreshSourceTrackIfNeeded")

      const overtaken = adapter.handleSourceTrackChanged()
      ;(adapter as any).resetForNavigation()
      ;(adapter as any).subtitlesSwitch.pendingStart = new Promise(() => {})
      void adapter.handleSourceTrackChanged()
      oldStart.resolve(true)
      await overtaken
      void adapter.handleSourceTrackChanged()

      expect(refreshSpy).toHaveBeenCalledTimes(2)
    })
  })

  it("stops the video it was showing when the page leaves the player", () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    const subtitlesScheduler = attachScheduler(adapter, true)
    const showNativeSubtitlesSpy = vi.spyOn((adapter as any).nativeCaptions, "showNativeSubtitles")

    adapter.notifyLeave()

    expect(subtitlesScheduler.stop).toHaveBeenCalled()
    expect(showNativeSubtitlesSpy).toHaveBeenCalled()
  })

  it("starts nothing again when the page leaves before a navigation resets", async () => {
    vi.useFakeTimers()
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, true)
    const handleNavigationSpy = vi.spyOn((adapter as any).navigation, "handleNavigation")

    adapter.notifyNavigation()
    adapter.notifyLeave()
    await vi.advanceTimersByTimeAsync(NAVIGATION_HANDLER_DELAY)

    expect(handleNavigationSpy).not.toHaveBeenCalled()
  })

  it("backs out of a start still checking for subtitles when the page leaves the player", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, false)
    const check = Promise.withResolvers<boolean>()
    subtitlesFetcher.hasAvailableSubtitles.mockReturnValue(check.promise)
    const startTranslationSpy = vi.spyOn((adapter as any).starter, "startTranslation")

    const switching = (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(
      SUBTITLES_SOURCE.NATIVE,
      { quiet: true },
    )
    adapter.notifyLeave()
    check.resolve(true)
    await switching

    expect(startTranslationSpy).not.toHaveBeenCalled()
  })

  it("builds no session for a start the page leaves while the provider resolves", async () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, true)
    await (adapter as any).sourceCache.getOrLoadSourceSubtitles()
    ;(adapter as any).session.sessionSubtitles = (adapter as any).sourceCache.sourceSubtitles
    const startSpy = vi
      .spyOn(TranslationCoordinator.prototype, "start")
      .mockImplementation(() => undefined)
    const provider = Promise.withResolvers<null>()
    mocks.resolveSubtitlesProvider.mockReturnValueOnce(provider.promise)

    const processing = (adapter as any).session.processTranslatedSubtitles({
      videoSubtitles: { aiSegmentation: false },
    })
    adapter.notifyLeave()
    provider.resolve(null)
    await processing

    expect(startSpy).not.toHaveBeenCalled()
    expect((adapter as any).session.translationCoordinator).toBeNull()

    startSpy.mockRestore()
  })

  it("backs out of a start whose track loads after the page leaves the player", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    attachScheduler(adapter, true)
    const track = Promise.withResolvers<Array<{ text: string; start: number; end: number }>>()
    subtitlesFetcher.fetch.mockReturnValueOnce(track.promise)
    const processSpy = vi.spyOn((adapter as any).session, "processTranslatedSubtitles")

    const starting = (adapter as any).starter.startTranslation()
    await vi.waitFor(() => expect(subtitlesFetcher.fetch).toHaveBeenCalled())
    adapter.notifyLeave()
    track.resolve([{ text: "hello", start: 0, end: 500 }])

    await expect(starting).resolves.toBe(false)
    expect(processSpy).not.toHaveBeenCalled()
  })

  it("drops the session of the video it leaves", () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, true)
    const coordinator = { stop: vi.fn<() => void>() }
    ;(adapter as any).session.translationCoordinator = coordinator
    ;(adapter as any).session.sessionProcessedFragments = [{ text: "hello", start: 0, end: 500 }]
    subtitlesStore.set(sourceTrackAtom, [{ text: "hello", start: 0, end: 500 }])

    adapter.notifyLeave()

    expect(coordinator.stop).toHaveBeenCalled()
    expect((adapter as any).session.translationCoordinator).toBeNull()
    expect((adapter as any).session.sessionProcessedFragments).toEqual([])
    expect(subtitlesStore.get(sourceTrackAtom)).toEqual([])
  })

  it("translates in a start that replaced one still resolving the provider", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    delete (adapter as any).config.selectors.nativeSubtitles
    attachStartableScheduler(adapter)
    // As a real fetcher answers once its track is loaded.
    subtitlesFetcher.shouldUseSameTrack.mockResolvedValue(true)
    const startSpy = vi
      .spyOn(TranslationCoordinator.prototype, "start")
      .mockImplementation(() => undefined)
    const firstProvider = Promise.withResolvers<null>()
    mocks.resolveSubtitlesProvider
      .mockReturnValueOnce(firstProvider.promise)
      .mockResolvedValueOnce(null)

    const first = (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)
    await vi.waitFor(() => expect(mocks.resolveSubtitlesProvider).toHaveBeenCalledOnce())
    await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)
    firstProvider.resolve(null)
    await first

    expect(startSpy).toHaveBeenCalledOnce()
    expect((adapter as any).session.translationCoordinator).not.toBeNull()

    startSpy.mockRestore()
  })

  it("resumes a session with the config as it is now, changed while subtitles were off", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, true)
    subtitlesFetcher.shouldUseSameTrack.mockResolvedValue(true)
    const coordinator = {
      applyConfig: vi.fn<(config: unknown) => void>(),
      clearFailed: vi.fn<() => void>(),
      start: vi.fn<() => void>(),
    }
    ;(adapter as any).session.translationCoordinator = coordinator
    ;(adapter as any).session.sessionProcessedFragments = [{ text: "hello", start: 0, end: 500 }]
    ;(adapter as any).session.sessionVideoId = ""
    const config = {
      language: {},
      providersConfig: [],
      videoSubtitles: { aiSegmentation: false, providerId: "google-translate-default" },
    }
    mocks.getLocalConfig.mockResolvedValue(config)

    await expect((adapter as any).starter.startTranslation()).resolves.toBe(true)

    expect(coordinator.applyConfig).toHaveBeenCalledWith(config)
    expect(coordinator.start).toHaveBeenCalledOnce()
    expect(coordinator.applyConfig.mock.invocationCallOrder[0]).toBeLessThan(
      coordinator.start.mock.invocationCallOrder[0]!,
    )
  })

  it("starts over instead of resuming cues cut under the other AI segmentation setting", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, true)
    subtitlesFetcher.shouldUseSameTrack.mockResolvedValue(true)
    const oldCoordinator = {
      applyConfig: vi.fn<(config: unknown) => void>(),
      clearFailed: vi.fn<() => void>(),
      start: vi.fn<() => void>(),
      stop: vi.fn<() => void>(),
    }
    const { session } = adapter as any
    session.translationCoordinator = oldCoordinator
    session.sessionProcessedFragments = [{ text: "hello", start: 0, end: 500 }]
    session.sessionVideoId = ""
    session.aiSegmentation = false
    const processTranslatedSubtitles = vi
      .spyOn(session, "processTranslatedSubtitles")
      .mockResolvedValue(undefined)
    mocks.getLocalConfig.mockResolvedValue({
      language: {},
      providersConfig: [],
      videoSubtitles: { aiSegmentation: true, providerId: "google-translate-default" },
    })

    await expect((adapter as any).starter.startTranslation()).resolves.toBe(true)

    expect(oldCoordinator.stop).toHaveBeenCalledOnce()
    expect(oldCoordinator.start).not.toHaveBeenCalled()
    expect(processTranslatedSubtitles).toHaveBeenCalledOnce()
  })

  it("takes the translate button off when the page leaves the player", () => {
    const { adapter } = createAdapter([])
    const button = {} as HTMLElement
    vi.stubGlobal("document", {
      title: "Test video",
      querySelector: vi.fn<(...args: any[]) => any>(() => null),
      getElementById: vi.fn<(id: string) => HTMLElement | null>((id) =>
        id === TRANSLATE_BUTTON_CONTAINER_ID ? button : null,
      ),
    })

    adapter.notifyLeave()

    expect(mocks.removeReactShadowHost).toHaveBeenCalledWith(button)
  })

  describe("an init still waiting on a player the page left", () => {
    function fakeVideo() {
      return {
        addEventListener: vi.fn<(...args: any[]) => any>(),
        removeEventListener: vi.fn<(...args: any[]) => any>(),
        currentTime: 0,
        readyState: 4,
      }
    }

    // Holds the video lookup until the returned call finds the video; other lookups find nothing.
    function holdVideoLookup() {
      const lookup = Promise.withResolvers<unknown>()
      mocks.waitForElement.mockImplementation((selector: string) =>
        selector === "video" ? lookup.promise : Promise.resolve(null),
      )
      return () => lookup.resolve(fakeVideo())
    }

    afterEach(() => {
      mocks.waitForElement.mockReset()
    })

    it("builds no scheduler and reports nothing missing", async () => {
      const { adapter } = createAdapter([])
      const lookup = Promise.withResolvers<unknown>()
      mocks.waitForElement.mockReturnValueOnce(lookup.promise)

      const waiting = (adapter as any).player.initializeScheduler()
      adapter.notifyLeave()
      lookup.resolve(null)
      await waiting

      expect(mocks.addToast).not.toHaveBeenCalled()
      expect((adapter as any).player.subtitlesScheduler).toBeNull()
    })

    it("leaves the scheduler to the init after a navigation reset", async () => {
      const { adapter } = createAdapter([])
      const oldLookup = Promise.withResolvers<unknown>()
      const newLookup = Promise.withResolvers<unknown>()
      mocks.waitForElement
        .mockReturnValueOnce(oldLookup.promise)
        .mockReturnValueOnce(newLookup.promise)
      const oldVideo = fakeVideo()
      const newVideo = fakeVideo()

      const first = (adapter as any).player.initializeScheduler()
      ;(adapter as any).resetForNavigation()
      const second = (adapter as any).player.initializeScheduler()
      oldLookup.resolve(oldVideo)
      newLookup.resolve(newVideo)
      await Promise.all([first, second])

      expect(oldVideo.addEventListener).not.toHaveBeenCalled()
      expect((adapter as any).player.subtitlesScheduler.getVideoElement()).toBe(newVideo)
    })

    it("leaves the auto-start to the init that follows the player back", async () => {
      const { adapter } = createAdapter([])
      const findVideo = holdVideoLookup()
      const autoStartSpy = vi.spyOn((adapter as any).startRequests, "tryAutoStartSubtitles")

      const initializing = adapter.initialize()
      adapter.notifyLeave()
      findVideo()
      await initializing

      expect(autoStartSpy).not.toHaveBeenCalled()
      expect(mocks.addToast).not.toHaveBeenCalled()
    })

    it("still listens for navigations after the page left it", async () => {
      const { adapter } = createAdapter([])
      ;(adapter as any).config.events = { navigateStart: "nav-start", navigateFinish: "nav-finish" }
      const addEventListener = vi.fn<(...args: any[]) => any>()
      vi.stubGlobal("window", { addEventListener })
      const findVideo = holdVideoLookup()

      const initializing = adapter.initialize()
      adapter.notifyLeave()
      findVideo()
      await initializing

      expect(addEventListener.mock.calls.map(([type]) => type)).toEqual(["nav-start", "nav-finish"])
    })

    it("starts nothing for a navigation the page left before its video came", async () => {
      const { adapter } = createAdapter([])
      const findVideo = holdVideoLookup()
      const autoStartSpy = vi.spyOn((adapter as any).startRequests, "tryAutoStartSubtitles")
      ;(adapter as any).navigation.hasPendingNavigationReset = true

      const navigating = (adapter as any).navigation.handleNavigation()
      adapter.notifyLeave()
      findVideo()
      await navigating

      expect(autoStartSpy).not.toHaveBeenCalled()
      expect((adapter as any).player.subtitlesScheduler).toBeNull()
    })

    it("starts nothing when the page leaves while it reads the config", async () => {
      const { adapter } = createAdapter([])
      const configRead = Promise.withResolvers<unknown>()
      mocks.getLocalConfig.mockReturnValueOnce(configRead.promise)
      const toggleSpy = vi
        .spyOn((adapter as any).startRequests, "toggleSubtitlesWithSource")
        .mockImplementation(() => undefined)

      const starting = (adapter as any).startRequests.tryAutoStartSubtitles()
      adapter.notifyLeave()
      configRead.resolve({ videoSubtitles: { platforms: { youtube: "auto" } } })
      await starting

      expect(toggleSpy).not.toHaveBeenCalled()
    })
  })

  it("does not reload subtitles when the selected track is unchanged", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])

    const subtitlesScheduler = attachScheduler(adapter, true)
    vi.mocked(subtitlesFetcher.shouldUseSameTrack).mockResolvedValue(true)

    const startTranslationSpy = vi
      .spyOn((adapter as any).starter, "startTranslation")
      .mockResolvedValue(undefined)

    await adapter.handleSourceTrackChanged()

    expect(subtitlesFetcher.shouldUseSameTrack).toHaveBeenCalledTimes(1)
    expect(subtitlesFetcher.cleanup).not.toHaveBeenCalled()
    expect(subtitlesScheduler.reset).not.toHaveBeenCalled()
    expect(subtitlesScheduler.setState).not.toHaveBeenCalled()
    expect(startTranslationSpy).not.toHaveBeenCalled()
  })

  it("delegates translated subtitle downloads to the downloader", async () => {
    const { adapter } = createAdapter([])
    const downloader = {
      download: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
      dispose: vi.fn<(...args: any[]) => any>(),
    }
    ;(adapter as any).translatedSubtitlesDownloader = downloader

    await adapter.downloadTranslatedSubtitles()

    expect(downloader.download).toHaveBeenCalledTimes(1)
  })

  it("returns false from startTranslation when the fetcher fails", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "x", start: 0, end: 1 }])
    subtitlesFetcher.fetch.mockRejectedValue(new Error("boom"))
    attachScheduler(adapter, true)

    await expect((adapter as any).starter.startTranslation()).resolves.toBe(false)
  })

  // Netflix answers the track check with a round trip to the page, which can take seconds.
  it("starts a fresh load without waiting on the fetcher's track check", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "x", start: 0, end: 1 }])
    subtitlesFetcher.shouldUseSameTrack.mockReturnValue(new Promise(() => {}))
    subtitlesFetcher.fetch.mockRejectedValue(new Error("boom"))
    attachScheduler(adapter, true)

    void (adapter as any).starter.startTranslation()

    await vi.waitFor(() => expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(1))
  })

  // The loading state has no auto-hide of its own, so a wall that only raises a
  // toast used to leave "Loading AI subtitles" pinned to the player forever.
  it("clears the loading state and anchors the AI wall to its trigger", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    const action = { label: "action.upgrade", url: "https://readfrog.app/pricing" }
    ;(adapter as any).subtitlesSwitch.source = SUBTITLES_SOURCE.AI
    subtitlesFetcher.fetch.mockRejectedValue(
      new ToastSubtitlesError("subtitles.errors.aiSubscriptionRequired", action),
    )
    const scheduler = attachScheduler(adapter, true)

    await expect((adapter as any).starter.startTranslation()).resolves.toBe(false)

    expect(scheduler.setState).toHaveBeenLastCalledWith("idle")
    expect(mocks.showAiSubtitlesWallToast).toHaveBeenCalledWith(
      "subtitles.errors.aiSubscriptionRequired",
      action,
    )
  })

  it("keeps the AI wall off a phone's menu, which is closing by then", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    ;(adapter as any).config.phonePlayer = { controlsLayer: "#controls", minFontSize: 14 }
    ;(adapter as any).subtitlesSwitch.source = SUBTITLES_SOURCE.AI
    subtitlesFetcher.fetch.mockRejectedValue(
      new OverlaySubtitlesError("subtitles.errors.aiServiceUnavailable"),
    )
    attachScheduler(adapter, true)

    await expect((adapter as any).starter.startTranslation()).resolves.toBe(false)

    expect(mocks.showAiSubtitlesPlayerToast).toHaveBeenCalledExactlyOnceWith(
      "subtitles.errors.aiServiceUnavailable",
      undefined,
    )
    expect(mocks.showAiSubtitlesWallToast).not.toHaveBeenCalled()
  })

  it("raises a toast without an action when the error carries none", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    ;(adapter as any).subtitlesSwitch.source = SUBTITLES_SOURCE.AI
    subtitlesFetcher.fetch.mockRejectedValue(
      new ToastSubtitlesError("subtitles.errors.aiVideoTooLong"),
    )
    attachScheduler(adapter, true)

    await expect((adapter as any).starter.startTranslation()).resolves.toBe(false)

    expect(mocks.showAiSubtitlesWallToast).toHaveBeenCalledWith(
      "subtitles.errors.aiVideoTooLong",
      undefined,
    )
  })

  // A toast is page-wide, so a start that a newer one, a navigation or a leave took over says nothing.
  it.each([
    new ToastSubtitlesError("subtitles.errors.aiSubscriptionRequired"),
    new OverlaySubtitlesError("subtitles.errors.aiRequestFailed"),
  ])("says nothing when a superseded AI start fails with %s", async (error) => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    ;(adapter as any).subtitlesSwitch.source = SUBTITLES_SOURCE.AI
    let failFetch: (reason: Error) => void = () => {}
    subtitlesFetcher.fetch.mockReturnValue(
      new Promise((_, reject) => {
        failFetch = reject
      }),
    )
    const scheduler = attachScheduler(adapter, true)

    const start = (adapter as any).starter.startTranslation()
    ;(adapter as any).lifecycle.switchGeneration.next()
    failFetch(error)

    await expect(start).resolves.toBe(false)
    expect(mocks.showAiSubtitlesWallToast).not.toHaveBeenCalled()
    expect(scheduler.setState).not.toHaveBeenCalledWith("idle")
    expect(scheduler.setState).not.toHaveBeenCalledWith("error", expect.anything())
  })

  // Only the AI request has a control on screen to point at. Anything else has
  // nothing on the player that would explain a toast pinned to that button.
  it("leaves a non-AI toast error docked in the page corner", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    subtitlesFetcher.fetch.mockRejectedValue(
      new ToastSubtitlesError("subtitles.errors.noSubtitlesFound"),
    )
    attachScheduler(adapter, true)

    await expect((adapter as any).starter.startTranslation()).resolves.toBe(false)

    expect(mocks.showSubtitlesErrorToast).toHaveBeenCalledWith(
      "subtitles.errors.noSubtitlesFound",
      undefined,
    )
    expect(mocks.showAiSubtitlesWallToast).not.toHaveBeenCalled()
  })

  // A superseded switch or a navigation rejects with DOMException("Aborted"),
  // whose message is not user copy and must never be painted on the player.
  it("stays silent when the run was aborted", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    subtitlesFetcher.fetch.mockRejectedValue(new DOMException("Aborted", "AbortError"))
    const scheduler = attachScheduler(adapter, true)

    await expect((adapter as any).starter.startTranslation()).resolves.toBe(false)

    expect(mocks.showSubtitlesErrorToast).not.toHaveBeenCalled()
    expect(mocks.showAiSubtitlesWallToast).not.toHaveBeenCalled()
    expect(scheduler.setState).not.toHaveBeenCalledWith("error", expect.anything())
  })

  // The overlay path already replaces the loading state and auto-hides itself;
  // resetting it here would wipe the message the user needs to read.
  it("keeps rendering overlay errors on the player instead of toasting them", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    subtitlesFetcher.fetch.mockRejectedValue(
      new OverlaySubtitlesError("subtitles.errors.aiRequestFailed"),
    )
    const scheduler = attachScheduler(adapter, true)

    await expect((adapter as any).starter.startTranslation()).resolves.toBe(false)

    expect(scheduler.setState).toHaveBeenLastCalledWith("error", {
      message: "subtitles.errors.aiRequestFailed",
    })
    expect(mocks.showSubtitlesErrorToast).not.toHaveBeenCalled()
    expect(mocks.showAiSubtitlesWallToast).not.toHaveBeenCalled()
  })

  it("refuses AI subtitles for live content with a toast before switching fetchers", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    ;(adapter as any).config.isLiveContent = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    const switchSubtitlesFetcher = vi
      .spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      .mockResolvedValue(undefined)

    await adapter.requestAiSubtitles()

    expect(mocks.showAiSubtitlesWallToast).toHaveBeenCalledWith(
      "subtitles.errors.aiLiveReplayUnsupported",
    )
    expect(switchSubtitlesFetcher).not.toHaveBeenCalled()
    expect(subtitlesFetcher.cleanup).not.toHaveBeenCalled()
  })

  it("refuses live content with the platform's own message when it has one", async () => {
    const { adapter } = createAdapter([])
    ;(adapter as any).config.isLiveContent = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    ;(adapter as any).config.liveContentMessage = () => "replays work once the stream ends"
    const switchSubtitlesFetcher = vi
      .spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      .mockResolvedValue(undefined)

    await adapter.requestAiSubtitles()

    expect(mocks.showAiSubtitlesWallToast).toHaveBeenCalledWith("replays work once the stream ends")
    expect(switchSubtitlesFetcher).not.toHaveBeenCalled()
  })

  // The server fetches audio without signing in, so a private video's job could only fail,
  // and only after minutes of waiting.
  it("refuses a private video with its own toast before switching fetchers", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    ;(adapter as any).config.isLiveContent = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValue(false)
    ;(adapter as any).config.isPrivateVideo = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValue(true)
    const switchSubtitlesFetcher = vi
      .spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      .mockResolvedValue(undefined)

    await adapter.requestAiSubtitles()

    expect(mocks.showAiSubtitlesWallToast).toHaveBeenCalledTimes(1)
    expect(mocks.showAiSubtitlesWallToast).toHaveBeenCalledWith(
      "subtitles.errors.aiPrivateVideoUnsupported",
    )
    expect(switchSubtitlesFetcher).not.toHaveBeenCalled()
    expect(subtitlesFetcher.cleanup).not.toHaveBeenCalled()
  })

  // Making a private live stream unlisted would not help, so the live message is the one to show.
  it("says a private live stream is live, not private", async () => {
    const { adapter } = createAdapter([])
    ;(adapter as any).config.isLiveContent = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    ;(adapter as any).config.isPrivateVideo = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValue(true)
    const switchSubtitlesFetcher = vi
      .spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      .mockResolvedValue(undefined)

    await adapter.requestAiSubtitles()

    expect(mocks.showAiSubtitlesWallToast).toHaveBeenCalledTimes(1)
    expect(mocks.showAiSubtitlesWallToast).toHaveBeenCalledWith(
      "subtitles.errors.aiLiveReplayUnsupported",
    )
    expect(switchSubtitlesFetcher).not.toHaveBeenCalled()
  })

  it("asks whether the video is live and whether it is private at the same time", async () => {
    const { adapter } = createAdapter([])
    let answerLive: (live: boolean) => void = () => {}
    ;(adapter as any).config.isLiveContent = () =>
      new Promise<boolean>((resolve) => {
        answerLive = resolve
      })
    const isPrivateVideo = vi.fn<() => Promise<boolean>>().mockResolvedValue(false)
    ;(adapter as any).config.isPrivateVideo = isPrivateVideo
    const switchSubtitlesFetcher = vi
      .spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      .mockResolvedValue(undefined)

    const request = adapter.requestAiSubtitles()
    await vi.waitFor(() => expect(isPrivateVideo).toHaveBeenCalledTimes(1))
    answerLive(false)
    await request

    expect(switchSubtitlesFetcher).toHaveBeenCalledWith(SUBTITLES_SOURCE.AI)
    expect(mocks.showAiSubtitlesWallToast).not.toHaveBeenCalled()
  })

  it("switches to the AI fetcher when the video is not live content", async () => {
    const { adapter } = createAdapter([])
    ;(adapter as any).config.isLiveContent = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValue(false)
    const switchSubtitlesFetcher = vi
      .spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      .mockResolvedValue(undefined)

    await adapter.requestAiSubtitles()

    expect(switchSubtitlesFetcher).toHaveBeenCalledWith(SUBTITLES_SOURCE.AI)
    expect(mocks.showAiSubtitlesWallToast).not.toHaveBeenCalled()
  })

  it("switches to the AI fetcher when the platform cannot tell live content apart", async () => {
    const { adapter } = createAdapter([])
    const switchSubtitlesFetcher = vi
      .spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
      .mockResolvedValue(undefined)

    await adapter.requestAiSubtitles()

    expect(switchSubtitlesFetcher).toHaveBeenCalledWith(SUBTITLES_SOURCE.AI)
    expect(mocks.showAiSubtitlesWallToast).not.toHaveBeenCalled()
  })

  it("reverts the source back to native so a failed AI switch can be retried", () => {
    const { adapter, subtitlesFetcher } = createAdapter([])
    const aiFetcher = { cleanup: vi.fn<(...args: any[]) => any>() }
    ;(adapter as any).subtitlesSwitch.fetcher = aiFetcher
    ;(adapter as any).subtitlesSwitch.source = SUBTITLES_SOURCE.AI
    subtitlesStore.set(subtitlesSourceAtom, SUBTITLES_SOURCE.AI)

    ;(adapter as any).subtitlesSwitch.revertToNativeSource()

    expect(aiFetcher.cleanup).toHaveBeenCalledTimes(1)
    expect((adapter as any).subtitlesSwitch.source).toBe(SUBTITLES_SOURCE.NATIVE)
    expect(subtitlesStore.get(subtitlesSourceAtom)).toBe(SUBTITLES_SOURCE.NATIVE)
    expect((adapter as any).subtitlesSwitch.fetcher).toBe(subtitlesFetcher)
  })

  it("does not revert to native when a newer switch supersedes the in-flight one", async () => {
    const { adapter } = createAdapter([])
    const aiFetcher = { cleanup: vi.fn<(...args: any[]) => any>() }
    ;(adapter as any).subtitlesSwitch.fetchers = {
      native: (adapter as any).subtitlesSwitch.fetchers.native,
      ai: () => aiFetcher,
    }
    const scheduler = attachScheduler(adapter, true)
    ;(scheduler as any).start = vi.fn<(...args: any[]) => any>()
    ;(scheduler as any).show = vi.fn<(...args: any[]) => any>()
    vi.spyOn((adapter as any).nativeCaptions, "hideNativeSubtitles").mockImplementation(() => {})
    vi.spyOn((adapter as any).nativeCaptions, "showNativeSubtitles").mockImplementation(() => {})

    let resolveStart: (value: boolean) => void = () => {}
    vi.spyOn((adapter as any).starter, "startTranslation").mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveStart = resolve
        }),
    )
    const revertSpy = vi
      .spyOn((adapter as any).subtitlesSwitch, "revertToNativeSource")
      .mockImplementation(() => {})

    const pending = (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.AI)
    ;(adapter as any).resetForNavigation()
    resolveStart(false)
    await pending

    expect(revertSpy).not.toHaveBeenCalled()
  })

  it("closes an open word lookup when subtitles are turned off by shortcut", () => {
    const { adapter } = createAdapter([])
    subtitlesStore.set(wordLookupAtom, { cueStart: 0, index: 0 })

    adapter.toggleSubtitlesByShortcut(false)

    expect(subtitlesStore.get(wordLookupAtom)).toBeNull()
  })

  it("disposes translated subtitle download state when navigation starts", () => {
    const { adapter } = createAdapter([])
    const downloader = {
      download: vi.fn<(...args: any[]) => any>(),
      dispose: vi.fn<(...args: any[]) => any>(),
    }
    ;(adapter as any).translatedSubtitlesDownloader = downloader
    attachScheduler(adapter, false)

    ;(adapter as any).clearVisibleStateForNavigation()

    expect(downloader.dispose).toHaveBeenCalledTimes(1)
  })

  it("publishes source track without seeding untranslated cues into the scheduler", async () => {
    const subtitles = [
      { text: "I agree.", start: 0, end: 500 },
      { text: "It is true.", start: 500, end: 1000 },
    ]
    const { adapter } = createAdapter(subtitles)
    const subtitlesScheduler = attachScheduler(adapter, true)

    mocks.getLocalConfig.mockResolvedValue({
      language: { targetCode: "zh-CN" },
      providersConfig: [],
      videoSubtitles: {
        aiSegmentation: false,
        providerId: null,
      },
    })

    await (adapter as any).sourceCache.getOrLoadSourceSubtitles()
    ;(adapter as any).session.sessionSubtitles = (adapter as any).sourceCache.sourceSubtitles

    const startSpy = vi
      .spyOn(TranslationCoordinator.prototype, "start")
      .mockImplementation(() => undefined)

    await (adapter as any).session.processTranslatedSubtitles()

    const sourceTrack = subtitlesStore.get(sourceTrackAtom)
    expect(sourceTrack.length).toBeGreaterThan(0)
    expect(sourceTrack.every((f) => f.translation === undefined)).toBe(true)

    // Scheduler must not receive untranslated seeds; only coordinator will push translations later.
    expect(subtitlesScheduler.supplementSubtitles).not.toHaveBeenCalled()
    expect(startSpy).toHaveBeenCalled()

    startSpy.mockRestore()
  })

  it("publishes the source track without waiting on the provider resolve", async () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 1000 }])
    attachScheduler(adapter, true)

    await (adapter as any).sourceCache.getOrLoadSourceSubtitles()
    ;(adapter as any).session.sessionSubtitles = (adapter as any).sourceCache.sourceSubtitles

    const startSpy = vi
      .spyOn(TranslationCoordinator.prototype, "start")
      .mockImplementation(() => undefined)

    // A hosted resolve reaches the network, and backgroundFetch carries no
    // timeout — so a dead connection never settles this. The original captions
    // need nothing from it, and this is the only path that puts captions on
    // screen for the translated flow: ordering it after the resolve left the
    // player in "loading" showing nothing at all.
    // Once, not permanently: clearAllMocks between tests drops calls but keeps
    // implementations, so a never-settling mockReturnValue would hang the next
    // test instead of this one.
    mocks.resolveSubtitlesProvider.mockReturnValueOnce(new Promise(() => {}))

    void (adapter as any).session.processTranslatedSubtitles()
    await Promise.resolve()
    await Promise.resolve()

    expect(subtitlesStore.get(sourceTrackAtom).length).toBeGreaterThan(0)

    startSpy.mockRestore()
  })

  it("syncs currentTimeMsAtom from the video when publishing the source track", async () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 1000 }])
    attachScheduler(adapter, true, 42.5)

    await (adapter as any).sourceCache.getOrLoadSourceSubtitles()
    ;(adapter as any).session.sessionSubtitles = (adapter as any).sourceCache.sourceSubtitles

    const startSpy = vi
      .spyOn(TranslationCoordinator.prototype, "start")
      .mockImplementation(() => undefined)

    await (adapter as any).session.processTranslatedSubtitles()

    expect(subtitlesStore.get(currentTimeMsAtom)).toBe(42_500)

    startSpy.mockRestore()
  })

  it("drops stale translations when an inactive track is refreshed", async () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, false)
    subtitlesStore.set(sourceTrackAtom, [{ text: "old", start: 0, end: 500 }])
    subtitlesStore.set(translatedTrackAtom, [
      { text: "old", start: 0, end: 500, translation: "旧" },
    ])

    await adapter.handleSourceTrackChanged()

    expect(subtitlesStore.get(translatedTrackAtom)).toEqual([])
  })

  it("resets the hidden session when an inactive track is refreshed", async () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    const subtitlesScheduler = attachScheduler(adapter, false)
    subtitlesStore.set(sourceTrackAtom, [{ text: "old", start: 0, end: 500 }])
    ;(adapter as any).session.sessionProcessedFragments = [
      { text: "old", start: 0, end: 500, translation: "旧" },
    ]
    ;(adapter as any).session.sessionVideoId = ""

    await adapter.handleSourceTrackChanged()

    // Otherwise re-enabling captions would resume the old cues against the new track.
    expect((adapter as any).session.sessionProcessedFragments).toEqual([])
    expect((adapter as any).session.sessionVideoId).toBeNull()
    expect(subtitlesScheduler.reset).toHaveBeenCalledTimes(1)
    expect(subtitlesStore.get(sourceTrackAtom).map((cue) => cue.text)).toEqual(["hello"])
  })

  it("refreshes the track while the transcript's first load is still in flight", async () => {
    const { adapter, subtitlesFetcher } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, false)
    let resolveFirstFetch!: (cues: unknown) => void
    subtitlesFetcher.fetch.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirstFetch = resolve
      }),
    )

    const firstLoad = adapter.ensureSourceTrackPublished()
    await vi.waitFor(() => expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(1))

    await adapter.handleSourceTrackChanged()

    // An empty atom used to read as "transcript not in use", dropping the change.
    expect(subtitlesFetcher.cleanup).toHaveBeenCalledTimes(1)
    expect(subtitlesFetcher.fetch).toHaveBeenCalledTimes(2)

    resolveFirstFetch([{ text: "old", start: 0, end: 500 }])
    await firstLoad.catch(() => undefined)

    expect(subtitlesStore.get(sourceTrackAtom).map((cue) => cue.text)).toEqual(["hello"])
  })

  it("auto-starts subtitles for a video that arrives with the learning panel open", async () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, false)
    mocks.getLocalConfig.mockResolvedValue({
      videoSubtitles: { platforms: { youtube: "manual", xcom: "manual", netflix: "manual" } },
    })
    const toggleSpy = vi
      .spyOn((adapter as any).startRequests, "toggleSubtitlesWithSource")
      .mockImplementation(() => undefined)
    subtitlesStore.set(subtitlesSidebarOpenAtom, true)

    await (adapter as any).startRequests.tryAutoStartSubtitles()

    expect(toggleSpy).toHaveBeenCalledExactlyOnceWith(true, "auto")
  })

  it("auto-starts subtitles when this platform is set to auto", async () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, false)
    mocks.getLocalConfig.mockResolvedValue({
      videoSubtitles: { platforms: { youtube: "auto", xcom: "manual", netflix: "manual" } },
    })
    const toggleSpy = vi
      .spyOn((adapter as any).startRequests, "toggleSubtitlesWithSource")
      .mockImplementation(() => undefined)

    await (adapter as any).startRequests.tryAutoStartSubtitles()

    expect(toggleSpy).toHaveBeenCalledExactlyOnceWith(true, "auto")
  })

  it("leaves the next video alone once simple mode has video subtitles switched off", async () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, false)
    mocks.getLocalConfig.mockResolvedValue({
      videoSubtitles: {
        enabled: false,
        platforms: { youtube: "auto", xcom: "manual", netflix: "manual" },
      },
    })
    const toggleSpy = vi
      .spyOn((adapter as any).startRequests, "toggleSubtitlesWithSource")
      .mockImplementation(() => undefined)

    await (adapter as any).startRequests.tryAutoStartSubtitles()

    expect(toggleSpy).not.toHaveBeenCalled()
  })

  it("ignores the modes of other platforms", async () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, false)
    mocks.getLocalConfig.mockResolvedValue({
      videoSubtitles: { platforms: { youtube: "manual", xcom: "auto", netflix: "auto" } },
    })
    const toggleSpy = vi
      .spyOn((adapter as any).startRequests, "toggleSubtitlesWithSource")
      .mockImplementation(() => undefined)

    await (adapter as any).startRequests.tryAutoStartSubtitles()

    expect(toggleSpy).not.toHaveBeenCalled()
  })

  it("leaves subtitles off when neither the platform mode nor the learning panel asks", async () => {
    const { adapter } = createAdapter([{ text: "hello", start: 0, end: 500 }])
    attachScheduler(adapter, false)
    mocks.getLocalConfig.mockResolvedValue({
      videoSubtitles: { platforms: { youtube: "manual", xcom: "manual", netflix: "manual" } },
    })
    const toggleSpy = vi
      .spyOn((adapter as any).startRequests, "toggleSubtitlesWithSource")
      .mockImplementation(() => undefined)

    await (adapter as any).startRequests.tryAutoStartSubtitles()

    expect(toggleSpy).not.toHaveBeenCalled()
  })

  describe("auto-start on X", () => {
    function setUpVideoWithoutSubtitles() {
      const { adapter, subtitlesFetcher } = createAdapter([])
      ;(adapter as any).config.platform = "xcom"
      // X hides its own captions through the text tracks, not a selector.
      delete (adapter as any).config.selectors.nativeSubtitles
      subtitlesFetcher.hasAvailableSubtitles.mockResolvedValue(false)
      let active = false
      const scheduler = {
        ...attachScheduler(adapter, false),
        isActive: vi.fn<() => boolean>(() => active),
        start: vi.fn<(...args: any[]) => any>(),
        show: vi.fn<(...args: any[]) => any>(() => {
          active = true
        }),
        hide: vi.fn<(...args: any[]) => any>(() => {
          active = false
        }),
      }
      ;(adapter as any).player.subtitlesScheduler = scheduler
      const autoStart = () =>
        (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE, {
          quiet: true,
        })
      return { adapter, scheduler, subtitlesFetcher, autoStart }
    }

    it("turns back off without a word when the video has no subtitles", async () => {
      const { scheduler, autoStart } = setUpVideoWithoutSubtitles()

      await autoStart()

      // Never shown, so the toggle does not flash ON while the video is checked.
      expect(scheduler.show).not.toHaveBeenCalled()
      expect(scheduler.setState).not.toHaveBeenCalledWith("loading", expect.anything())
      expect(scheduler.setState).not.toHaveBeenCalledWith("error", expect.anything())
      expect(scheduler.isActive()).toBe(false)
    })

    it("stays quiet when a subtitle track turns out to be empty", async () => {
      const { scheduler, subtitlesFetcher, autoStart } = setUpVideoWithoutSubtitles()
      subtitlesFetcher.hasAvailableSubtitles.mockResolvedValue(true)

      await autoStart()

      expect(scheduler.setState).not.toHaveBeenCalledWith("error", expect.anything())
      expect(scheduler.isActive()).toBe(false)
    })

    it("stays quiet when the check cannot reach the video", async () => {
      const { scheduler, subtitlesFetcher, autoStart } = setUpVideoWithoutSubtitles()
      subtitlesFetcher.hasAvailableSubtitles.mockRejectedValue(
        new OverlaySubtitlesError("video not found"),
      )

      await autoStart()

      expect(scheduler.show).not.toHaveBeenCalled()
      expect(scheduler.setState).not.toHaveBeenCalledWith("error", expect.anything())
      expect(scheduler.isActive()).toBe(false)
    })

    it("stays quiet when the video goes missing after the check", async () => {
      const { scheduler, subtitlesFetcher, autoStart } = setUpVideoWithoutSubtitles()
      subtitlesFetcher.hasAvailableSubtitles
        .mockResolvedValueOnce(true)
        .mockRejectedValueOnce(new VideoNotFoundError())

      await autoStart()

      expect(scheduler.setState).not.toHaveBeenCalledWith("error", expect.anything())
      expect(scheduler.isActive()).toBe(false)
    })

    it("tells a reader who asked that the video cannot be reached", async () => {
      const { adapter, scheduler, subtitlesFetcher } = setUpVideoWithoutSubtitles()
      subtitlesFetcher.hasAvailableSubtitles.mockRejectedValue(
        new OverlaySubtitlesError("video not found"),
      )

      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)

      expect(scheduler.setState).toHaveBeenCalledWith("error", { message: "video not found" })
    })

    it("turns on once the check finds subtitles", async () => {
      const { adapter, scheduler, subtitlesFetcher, autoStart } = setUpVideoWithoutSubtitles()
      subtitlesFetcher.hasAvailableSubtitles.mockResolvedValue(true)
      const startTranslationSpy = vi
        .spyOn((adapter as any).starter, "startTranslation")
        .mockResolvedValue(true)

      await autoStart()

      expect(scheduler.show).toHaveBeenCalled()
      expect(startTranslationSpy).toHaveBeenCalledWith({ quiet: true })
    })

    it("keeps a start the reader made while the check ran", async () => {
      const { adapter, scheduler, subtitlesFetcher, autoStart } = setUpVideoWithoutSubtitles()
      const check = Promise.withResolvers<boolean>()
      subtitlesFetcher.hasAvailableSubtitles.mockReturnValueOnce(check.promise)
      vi.spyOn((adapter as any).starter, "startTranslation").mockResolvedValue(true)

      const quietStart = autoStart()
      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)
      check.resolve(false)
      await quietStart

      expect(scheduler.hide).not.toHaveBeenCalled()
      expect(scheduler.isActive()).toBe(true)
    })

    it("drops a check that comes back after a navigation began", async () => {
      vi.useFakeTimers()
      const { adapter, subtitlesFetcher, autoStart } = setUpVideoWithoutSubtitles()
      const check = Promise.withResolvers<boolean>()
      subtitlesFetcher.hasAvailableSubtitles.mockReturnValue(check.promise)
      const startTranslationSpy = vi.spyOn((adapter as any).starter, "startTranslation")

      const switching = autoStart()
      adapter.notifyNavigation()
      check.resolve(true)
      await switching

      expect(startTranslationSpy).not.toHaveBeenCalled()
    })

    it("only goes quiet for an automatic start", () => {
      const { adapter } = setUpVideoWithoutSubtitles()
      const switchSpy = vi
        .spyOn((adapter as any).subtitlesSwitch, "switchSubtitlesFetcher")
        .mockResolvedValue(undefined)

      ;(adapter as any).startRequests.toggleSubtitlesWithSource(true, "auto")
      adapter.toggleSubtitlesManually(true)

      expect(switchSpy.mock.calls.map((call) => (call[1] as any).quiet)).toEqual([true, false])
    })

    it("still tells a reader who asked that the video has none", async () => {
      const { adapter, scheduler } = setUpVideoWithoutSubtitles()

      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)

      expect(scheduler.setState).toHaveBeenCalledWith("error", {
        message: new NoSubtitlesError().message,
      })
      expect(scheduler.isActive()).toBe(true)
    })

    it.each([
      [
        "offers AI subtitles where AI can make them",
        false,
        { message: new NoSubtitlesError().message, offersAiSubtitles: true },
      ],
      ["offers nothing on a player that hides its errors", true, { message: "" }],
    ])("%s", async (_, silentErrors, stateData) => {
      const { adapter, scheduler } = setUpVideoWithoutSubtitles()
      ;(adapter as any).config.silentErrors = silentErrors
      ;(adapter as any).subtitlesSwitch.fetchers.ai = vi.fn<() => unknown>()

      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)

      expect(scheduler.setState).toHaveBeenLastCalledWith("error", stateData)
    })

    it("offers nothing in an iframe player, whose controls cover the offer", async () => {
      const { adapter, scheduler } = setUpVideoWithoutSubtitles()
      ;(adapter as any).config.embedded = true
      ;(adapter as any).subtitlesSwitch.fetchers.ai = vi.fn<() => unknown>()
      vi.stubGlobal("window", { self: {}, top: {} })

      await (adapter as any).subtitlesSwitch.switchSubtitlesFetcher(SUBTITLES_SOURCE.NATIVE)

      expect(scheduler.setState).toHaveBeenLastCalledWith("error", {
        message: new NoSubtitlesError().message,
      })
    })
  })

  it("replaceSourceTrackWindow drops cues that overlap the window by interval", () => {
    const { adapter } = createAdapter([])
    attachScheduler(adapter, true)

    // Spans into the replace window even though its start is before windowStart.
    subtitlesStore.set(sourceTrackAtom, [
      { text: "overlap", start: 0, end: 1500 },
      { text: "after", start: 2000, end: 3000 },
    ])

    ;(adapter as any).session.replaceSourceTrackWindow(1000, 2000, [
      { text: "recut", start: 1000, end: 2000 },
    ])

    expect(subtitlesStore.get(sourceTrackAtom)).toEqual([
      { text: "recut", start: 1000, end: 2000 },
      { text: "after", start: 2000, end: 3000 },
    ])
  })
})
