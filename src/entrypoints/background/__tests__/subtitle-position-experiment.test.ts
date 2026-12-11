import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"

type Handler = (message: { data: unknown }) => unknown

interface CapturedEvent {
  event: string
  properties: Record<string, unknown>
  timestamp?: Date
}

const handlers = new Map<string, Handler>()
const analytics = vi.hoisted(() => ({
  enabled: true,
  installId: "install-6",
  capture: vi.fn<(input: CapturedEvent) => Promise<void>>(),
}))
const fetchMock = vi.fn<typeof fetch>()

vi.mock("@/utils/message", () => ({
  onMessage: (type: string, handler: Handler) => {
    handlers.set(type, handler)
    return () => handlers.delete(type)
  },
}))

vi.mock("../analytics", () => ({
  isAnalyticsEnabled: async () => analytics.enabled,
  getAnalyticsInstallId: async () => analytics.installId,
  captureExperimentEventInBackground: (input: CapturedEvent) => analytics.capture(input),
}))

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
// 10:00 on 2026-12-10 in Shanghai, the time zone analytics days are counted in.
const T0 = Date.UTC(2026, 11, 10, 2)
const ENDS_AT = Date.UTC(2027, 3, 1)

/** The API's answer, as oRPC's RPC protocol carries it. */
function answerRunning(running: boolean | undefined) {
  fetchMock.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          json: { experiments: running === undefined ? {} : { "subtitle-position": running } },
        }),
        { headers: { "content-type": "application/json" } },
      ),
  )
}

async function load() {
  return import("../subtitle-position-experiment")
}

/** An install that has seen its arm, so its days count. */
async function loadExposed(at = T0) {
  const experiment = await load()
  answerRunning(true)
  await experiment.getSubtitlePositionVariant(() => at)
  await experiment.recordSubtitlePositionExposure(() => at)
  analytics.capture.mockClear()
  return experiment
}

function captured(event: string) {
  return analytics.capture.mock.calls.filter(([input]) => input.event === event)
}

beforeEach(() => {
  fakeBrowser.reset()
  vi.resetModules()
  handlers.clear()
  analytics.enabled = true
  analytics.installId = "install-6"
  analytics.capture.mockReset()
  analytics.capture.mockResolvedValue(undefined)
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("getSubtitlePositionVariant", () => {
  it("gives a running experiment's arm from the install ID", async () => {
    answerRunning(true)
    const { getSubtitlePositionVariant } = await load()
    expect(await getSubtitlePositionVariant(() => T0)).toBe("test")

    analytics.installId = "install-0"
    expect(await getSubtitlePositionVariant(() => T0 + 1)).toBe("control")
  })

  it("asks our API nothing, and gives no arm, with analytics off", async () => {
    analytics.enabled = false
    answerRunning(true)
    const { getSubtitlePositionVariant } = await load()

    expect(await getSubtitlePositionVariant(() => T0)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("gives no arm and asks nothing once the experiment has ended", async () => {
    answerRunning(true)
    const { getSubtitlePositionVariant } = await load()
    expect(await getSubtitlePositionVariant(() => T0)).toBe("test")

    expect(await getSubtitlePositionVariant(() => ENDS_AT)).toBeNull()
    expect(await getSubtitlePositionVariant(() => ENDS_AT + 2 * HOUR)).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("keeps an install in its arm when the API fails or leaves the experiment out", async () => {
    answerRunning(true)
    const { getSubtitlePositionVariant } = await load()
    expect(await getSubtitlePositionVariant(() => T0)).toBe("test")

    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    expect(await getSubtitlePositionVariant(() => T0 + HOUR)).toBe("test")
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(await getSubtitlePositionVariant(() => T0 + HOUR + 1)).toBe("test")

    answerRunning(undefined)
    expect(await getSubtitlePositionVariant(() => T0 + 2 * HOUR)).toBe("test")
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(await getSubtitlePositionVariant(() => T0 + 2 * HOUR + 1)).toBe("test")
  })

  it("goes back to the subtitles as they were once the API says the experiment stopped", async () => {
    answerRunning(true)
    const { getSubtitlePositionVariant } = await load()
    expect(await getSubtitlePositionVariant(() => T0)).toBe("test")

    answerRunning(false)
    await getSubtitlePositionVariant(() => T0 + HOUR)
    await vi.waitFor(async () =>
      expect(await getSubtitlePositionVariant(() => T0 + HOUR + 1)).toBeNull(),
    )
  })

  it("gives no arm when the API has never answered", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    const { getSubtitlePositionVariant } = await load()
    expect(await getSubtitlePositionVariant(() => T0)).toBeNull()
  })
})

describe("recordSubtitlePositionExposure", () => {
  it("sends experiment_exposed once per install, with the arm where PostHog reads it", async () => {
    answerRunning(true)
    const { getSubtitlePositionVariant, recordSubtitlePositionExposure } = await load()
    await getSubtitlePositionVariant(() => T0)

    await Promise.all([
      recordSubtitlePositionExposure(() => T0),
      recordSubtitlePositionExposure(() => T0),
    ])
    await recordSubtitlePositionExposure(() => T0 + DAY)

    expect(analytics.capture).toHaveBeenCalledTimes(1)
    expect(analytics.capture).toHaveBeenCalledWith({
      event: "experiment_exposed",
      properties: {
        experiment: "subtitle-position",
        variant: "test",
        "$feature/subtitle-position": "test",
      },
    })
  })

  it("sends nothing with analytics off, after the end, or while the experiment isn't running", async () => {
    const { getSubtitlePositionVariant, recordSubtitlePositionExposure } = await load()

    answerRunning(false)
    await getSubtitlePositionVariant(() => T0)
    await recordSubtitlePositionExposure(() => T0)

    answerRunning(true)
    await getSubtitlePositionVariant(() => T0 + HOUR)
    await vi.waitFor(async () =>
      expect(await getSubtitlePositionVariant(() => T0 + HOUR + 1)).toBe("test"),
    )
    analytics.enabled = false
    await recordSubtitlePositionExposure(() => T0 + HOUR)
    analytics.enabled = true
    await recordSubtitlePositionExposure(() => ENDS_AT)

    expect(analytics.capture).not.toHaveBeenCalled()
  })
})

describe("subtitle daily stats", () => {
  it("adds up a day's counts and sends them once, the day after", async () => {
    const { recordSubtitleDailyStats, flushSubtitleDailyStats } = await loadExposed()

    await recordSubtitleDailyStats(
      { watch_seconds: 30, word_lookups: 2, control_shows: 4 },
      () => T0,
    )
    await recordSubtitleDailyStats({ watch_seconds: 45, notes_saved: 1, moves: 0 }, () => T0 + HOUR)
    await flushSubtitleDailyStats(() => T0 + 2 * HOUR)
    expect(analytics.capture).not.toHaveBeenCalled()

    await flushSubtitleDailyStats(() => T0 + DAY)
    await flushSubtitleDailyStats(() => T0 + DAY + HOUR)
    await flushSubtitleDailyStats(() => T0 + 2 * DAY)

    // Sent a day later, it names the day counted and is stamped with that day's last counts.
    expect(captured("subtitle_daily_stats")).toEqual([
      [
        {
          event: "subtitle_daily_stats",
          timestamp: new Date(T0 + HOUR),
          properties: {
            variant: "test",
            "$feature/subtitle-position": "test",
            day: "2026-12-10",
            watch_seconds: 75,
            word_lookups: 2,
            notes_saved: 1,
            control_shows: 4,
            moves: 0,
            drags: 0,
            turned_off: 0,
            quick_pause_resume: 0,
          },
        },
      ],
    ])
  })

  it("sends the day before first when a new day's counts come in", async () => {
    const { recordSubtitleDailyStats } = await loadExposed()

    await recordSubtitleDailyStats({ drags: 1 }, () => T0)
    await recordSubtitleDailyStats({ turned_off: 1 }, () => T0 + DAY)

    expect(captured("subtitle_daily_stats")).toHaveLength(1)
    expect(captured("subtitle_daily_stats")[0]![0].properties).toMatchObject({
      day: "2026-12-10",
      drags: 1,
      turned_off: 0,
    })
    expect(captured("subtitle_daily_stats")[0]![0].timestamp).toEqual(new Date(T0))
    expect(await storage.getItem("local:subtitleDailyStats")).toMatchObject({
      counts: { drags: 0, turned_off: 1 },
    })
  })

  it("keeps no counts for an install that hasn't seen its arm", async () => {
    answerRunning(true)
    const { getSubtitlePositionVariant, recordSubtitleDailyStats, flushSubtitleDailyStats } =
      await load()
    await getSubtitlePositionVariant(() => T0)

    await recordSubtitleDailyStats({ watch_seconds: 30 }, () => T0)
    await flushSubtitleDailyStats(() => T0 + DAY)

    expect(analytics.capture).not.toHaveBeenCalled()
  })

  it("keeps and sends nothing with analytics off", async () => {
    const { recordSubtitleDailyStats, flushSubtitleDailyStats } = await loadExposed()

    await recordSubtitleDailyStats({ watch_seconds: 30 }, () => T0)
    analytics.enabled = false
    await recordSubtitleDailyStats({ watch_seconds: 30 }, () => T0 + HOUR)
    await flushSubtitleDailyStats(() => T0 + DAY)

    expect(analytics.capture).not.toHaveBeenCalled()
    expect(await storage.getItem("local:subtitleDailyStats")).toBeNull()
  })

  it("takes only whole, positive counts it knows", async () => {
    const { normalizeSubtitleDailyStatsReport } = await load()

    expect(
      normalizeSubtitleDailyStatsReport({
        watch_seconds: 12,
        word_lookups: -1,
        drags: 1.5,
        moves: "3",
        future_count: 2,
      }),
    ).toEqual({ watch_seconds: 12 })
    expect(normalizeSubtitleDailyStatsReport({ moves: 0 })).toBeNull()
    expect(normalizeSubtitleDailyStatsReport(null)).toBeNull()
  })
})

describe("setupSubtitlePositionExperimentHandlers", () => {
  it("sends yesterday's counts when the service worker starts, and asks our API nothing", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["Date"] })
    try {
      const exposed = await loadExposed()
      await exposed.recordSubtitleDailyStats({ watch_seconds: 60 }, () => T0)
      fetchMock.mockClear()
      vi.setSystemTime(T0 + DAY)

      vi.resetModules()
      const { setupSubtitlePositionExperimentHandlers } = await load()
      setupSubtitlePositionExperimentHandlers()

      await vi.waitFor(() => expect(captured("subtitle_daily_stats")).toHaveLength(1))
      expect(fetchMock).not.toHaveBeenCalled()
      expect([...handlers.keys()].sort()).toEqual([
        "getSubtitlePositionVariant",
        "recordSubtitleDailyStats",
        "reportSubtitlePositionExposure",
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})
