import type { LogRecord } from "@/utils/logging/logger"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { loggedError, logRecord } from "@/utils/logging/testing"

const { alarms, cacheTables, requestTable, pruneChatImages } = vi.hoisted(() => {
  function createTableMock() {
    const deleteEntries = vi.fn<() => Promise<number>>()
    const below = vi.fn<(cutoff: Date) => { delete: typeof deleteEntries }>()
    const where = vi.fn<(index: string) => { below: typeof below }>()
    const clear = vi.fn<() => Promise<void>>()
    return { where, below, delete: deleteEntries, clear }
  }

  const toArray = vi.fn<() => Promise<{ key: string }[]>>()
  const limit = vi.fn<(count: number) => { toArray: typeof toArray }>()
  return {
    pruneChatImages: vi.fn<() => Promise<number>>(),
    alarms: {
      get: vi.fn<(name: string) => Promise<{ name: string } | null>>(),
      create: vi.fn<(name: string, schedule: object) => Promise<void>>(),
      onAlarm: {
        addListener: vi.fn<(listener: (alarm: { name: string }) => Promise<void>) => void>(),
      },
    },
    cacheTables: {
      translationCache: createTableMock(),
      articleSummaryCache: createTableMock(),
      aiSegmentationCache: createTableMock(),
    },
    requestTable: {
      ...createTableMock(),
      count: vi.fn<() => Promise<number>>(),
      orderBy: vi.fn<(index: string) => { limit: typeof limit }>(),
      limit,
      toArray,
      bulkDelete: vi.fn<(keys: string[]) => Promise<void>>(),
    },
  }
})

vi.mock("#imports", () => ({ browser: { alarms } }))
vi.mock("wxt/browser", () => ({ browser: { alarms } }))
vi.mock("@/utils/db/dexie/db", () => ({
  db: { ...cacheTables, batchRequestRecord: requestTable },
}))
vi.mock("@/utils/chat/image-store", () => ({ pruneChatImages }))

const CHAT_IMAGE_ALARM = "chat-image-cleanup"

const caches = [
  {
    alarm: "cache-cleanup",
    table: cacheTables.translationCache,
    label: "Translation cache",
    clear: "cleanupAllTranslationCache",
  },
  {
    alarm: "summary-cache-cleanup",
    table: cacheTables.articleSummaryCache,
    label: "Summary cache",
    clear: "cleanupAllSummaryCache",
  },
  {
    alarm: "ai-segmentation-cache-cleanup",
    table: cacheTables.aiSegmentationCache,
    label: "AI segmentation cache",
    clear: "cleanupAllAiSegmentationCache",
  },
] as const

const jobs = [
  ...caches,
  { alarm: "request-record-cleanup", table: requestTable, clear: "cleanupAllRequestRecords" },
] as const

let logs: LogRecord[] = []

async function setUpAlarmListener() {
  // vi.resetModules() brings a fresh logger with the fresh module; capture that one.
  logs = (await import("@/utils/logging/testing")).captureLogs()
  const { setUpDatabaseCleanup } = await import("../db-cleanup")
  await setUpDatabaseCleanup()
  return alarms.onAlarm.addListener.mock.calls[0]![0]
}

describe("database cleanup", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-05T12:30:00.000Z"))

    alarms.get.mockResolvedValue(null)
    alarms.create.mockResolvedValue(undefined)

    for (const { table } of jobs) {
      table.delete.mockResolvedValue(0)
      table.below.mockReturnValue({ delete: table.delete })
      table.where.mockReturnValue({ below: table.below })
      table.clear.mockResolvedValue(undefined)
    }

    requestTable.count.mockResolvedValue(0)
    requestTable.toArray.mockResolvedValue([])
    requestTable.limit.mockReturnValue({ toArray: requestTable.toArray })
    requestTable.orderBy.mockReturnValue({ limit: requestTable.limit })
    requestTable.bulkDelete.mockResolvedValue(undefined)
    pruneChatImages.mockResolvedValue(0)
  })

  afterEach(() => vi.useRealTimers())

  it("creates daily alarms with a one-minute delay without running cleanup on setup", async () => {
    await setUpAlarmListener()

    expect(alarms.create).toHaveBeenCalledTimes(5)
    expect(alarms.onAlarm.addListener).toHaveBeenCalledTimes(1)
    for (const { alarm, table } of jobs) {
      expect(alarms.create).toHaveBeenCalledWith(alarm, {
        delayInMinutes: 1,
        periodInMinutes: 1440,
      })
      expect(table.where).not.toHaveBeenCalled()
    }
    expect(alarms.create).toHaveBeenCalledWith(CHAT_IMAGE_ALARM, {
      delayInMinutes: 1,
      periodInMinutes: 1440,
    })
    expect(requestTable.count).not.toHaveBeenCalled()
    expect(pruneChatImages).not.toHaveBeenCalled()
  })

  it("registers the listener before awaiting existing alarms", async () => {
    const { setUpDatabaseCleanup } = await import("../db-cleanup")
    const setup = setUpDatabaseCleanup()

    expect(alarms.onAlarm.addListener).toHaveBeenCalledTimes(1)
    const listener = alarms.onAlarm.addListener.mock.calls[0]![0]
    await listener({ name: "cache-cleanup" })
    expect(cacheTables.translationCache.delete).toHaveBeenCalledTimes(1)
    await setup
  })

  it("does not recreate alarms when they already exist", async () => {
    alarms.get.mockImplementation(async (name) => ({ name }))
    await setUpAlarmListener()

    expect(alarms.create).not.toHaveBeenCalled()
  })

  it.each(jobs)("adds missing $alarm alongside existing alarms", async ({ alarm }) => {
    alarms.get.mockImplementation(async (name) => (name === alarm ? null : { name }))
    await setUpAlarmListener()

    expect(alarms.create).toHaveBeenCalledExactlyOnceWith(alarm, {
      delayInMinutes: 1,
      periodInMinutes: 1440,
    })
  })

  it.each(jobs)("runs only the matching cleanup for $alarm", async ({ alarm, table }) => {
    const listener = await setUpAlarmListener()
    await listener({ name: alarm })

    for (const job of jobs) {
      expect(job.table.delete).toHaveBeenCalledTimes(job.table === table ? 1 : 0)
      expect(job.table.clear).not.toHaveBeenCalled()
    }
    expect(requestTable.count).toHaveBeenCalledTimes(table === requestTable ? 1 : 0)
    expect(pruneChatImages).not.toHaveBeenCalled()
  })

  it("ignores unrelated alarms", async () => {
    const listener = await setUpAlarmListener()
    await listener({ name: "unrelated-alarm" })

    for (const { table } of jobs) {
      expect(table.where).not.toHaveBeenCalled()
    }
    expect(requestTable.count).not.toHaveBeenCalled()
    expect(pruneChatImages).not.toHaveBeenCalled()
  })

  it("lets go of the Chat images no message names, and only those, on their alarm", async () => {
    pruneChatImages.mockResolvedValueOnce(3)
    const listener = await setUpAlarmListener()
    await listener({ name: CHAT_IMAGE_ALARM })

    expect(pruneChatImages).toHaveBeenCalledTimes(1)
    for (const { table } of jobs) expect(table.where).not.toHaveBeenCalled()
    expect(logs).toContainEqual(
      logRecord("info", "Deleted Chat images no message names", { deletedCount: 3 }),
    )

    // Nothing to let go of: nothing is logged.
    await listener({ name: CHAT_IMAGE_ALARM })
    expect(logs.filter((record) => record.level === "info")).toHaveLength(1)
  })

  it("logs a failure to let go of Chat images without rejecting the alarm handler", async () => {
    pruneChatImages.mockRejectedValueOnce(new Error("Database unavailable"))
    const listener = await setUpAlarmListener()

    await expect(listener({ name: CHAT_IMAGE_ALARM })).resolves.toBeUndefined()
    expect(logs.filter((record) => record.level === "error")).toEqual([
      logRecord("error", "Failed to delete Chat images no message names", {
        error: loggedError("Database unavailable"),
      }),
    ])
  })

  it.each(caches)(
    "expires $label using a fresh seven-day createdAt cutoff on each run",
    async ({ alarm, table, label }) => {
      table.delete.mockResolvedValue(3)
      const listener = await setUpAlarmListener()
      await listener({ name: alarm })

      expect(table.where).toHaveBeenCalledExactlyOnceWith("createdAt")
      expect(table.below).toHaveBeenCalledExactlyOnceWith(new Date("2026-08-29T12:30:00.000Z"))
      expect(table.delete).toHaveBeenCalledTimes(1)
      expect(logs).toContainEqual(
        logRecord("info", "Deleted expired entries", { label, deletedCount: 3 }),
      )

      vi.setSystemTime(new Date("2026-09-06T12:30:00.000Z"))
      await listener({ name: alarm })
      expect(table.below).toHaveBeenLastCalledWith(new Date("2026-08-30T12:30:00.000Z"))
    },
  )

  it.each(caches)("does not log when $label has no expired entries", async ({ alarm }) => {
    const listener = await setUpAlarmListener()
    await listener({ name: alarm })

    expect(logs.filter((record) => record.level === "info")).toEqual([])
  })

  it.each(caches)(
    "logs $label failures without rejecting or preventing later cleanup",
    async ({ alarm, table, label }) => {
      const error = new Error("Database unavailable")
      table.delete.mockRejectedValueOnce(error)
      const listener = await setUpAlarmListener()

      await expect(listener({ name: alarm })).resolves.toBeUndefined()
      expect(logs.filter((record) => record.level === "error")).toEqual([
        logRecord("error", "Failed to delete expired entries", {
          label,
          error: loggedError("Database unavailable"),
        }),
      ])
      expect(logs.filter((record) => record.level === "info")).toEqual([])

      table.delete.mockResolvedValueOnce(2)
      await listener({ name: alarm })
      expect(logs).toContainEqual(
        logRecord("info", "Deleted expired entries", { label, deletedCount: 2 }),
      )
    },
  )

  it("trims excess request records oldest first and also expires records older than 120 days", async () => {
    requestTable.count.mockResolvedValue(10002)
    requestTable.toArray.mockResolvedValue([{ key: "oldest" }, { key: "next-oldest" }])
    const listener = await setUpAlarmListener()
    await listener({ name: "request-record-cleanup" })

    expect(requestTable.orderBy).toHaveBeenCalledExactlyOnceWith("createdAt")
    expect(requestTable.limit).toHaveBeenCalledExactlyOnceWith(2)
    expect(requestTable.bulkDelete).toHaveBeenCalledExactlyOnceWith(["oldest", "next-oldest"])
    expect(requestTable.where).toHaveBeenCalledExactlyOnceWith("createdAt")
    expect(requestTable.below).toHaveBeenCalledExactlyOnceWith(new Date("2026-05-08T12:30:00.000Z"))
    expect(requestTable.delete).toHaveBeenCalledTimes(1)
  })

  it.each([9999, 10000])(
    "still expires request records without trimming a count of %i",
    async (count) => {
      requestTable.count.mockResolvedValue(count)
      const listener = await setUpAlarmListener()
      await listener({ name: "request-record-cleanup" })

      expect(requestTable.orderBy).not.toHaveBeenCalled()
      expect(requestTable.bulkDelete).not.toHaveBeenCalled()
      expect(requestTable.below).toHaveBeenCalledExactlyOnceWith(
        new Date("2026-05-08T12:30:00.000Z"),
      )
      expect(requestTable.delete).toHaveBeenCalledTimes(1)
    },
  )

  it("logs request cleanup failures without rejecting the alarm handler", async () => {
    const error = new Error("Database unavailable")
    requestTable.count.mockRejectedValueOnce(error)
    const listener = await setUpAlarmListener()

    await expect(listener({ name: "request-record-cleanup" })).resolves.toBeUndefined()
    expect(logs).toContainEqual(
      logRecord("error", "Failed to cleanup old request records", {
        error: loggedError("Database unavailable"),
      }),
    )
  })

  it.each(jobs)("propagates manual $clear failures to the caller", async ({ table, clear }) => {
    const error = new Error("Database unavailable")
    table.clear.mockRejectedValueOnce(error)
    const cleanup = await import("../db-cleanup")

    await expect(cleanup[clear]()).rejects.toBe(error)
    expect(table.clear).toHaveBeenCalledTimes(1)
  })
})
