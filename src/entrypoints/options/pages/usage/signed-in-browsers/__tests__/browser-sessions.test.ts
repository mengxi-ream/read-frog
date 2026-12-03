import { describe, expect, it } from "vitest"
import { daysSinceLastActive, sortSessions, summarizeUserAgent } from "../browser-sessions"

const MOZILLA = "Mozilla/5.0"

describe("summarizeUserAgent", () => {
  it.each([
    [
      "(Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
      "Chrome · macOS",
      false,
    ],
    [
      "(Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0",
      "Edge · macOS",
      false,
    ],
    [
      "(Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15",
      "Safari · macOS",
      false,
    ],
    [
      "(iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1",
      "Safari · iPhone",
      true,
    ],
    [
      "(iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/158.0.0.0 Mobile/15E148 Safari/604.1",
      "Chrome · iPhone",
      true,
    ],
    ["(Android 14; Mobile; rv:160.0) Gecko/160.0 Firefox/160.0", "Firefox · Android", true],
    [
      "(Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
      "Chrome · Windows",
      false,
    ],
    [
      "(Windows NT 10.0; Win64; x64; rv:161.0) Gecko/20100101 Firefox/161.0",
      "Firefox · Windows",
      false,
    ],
    [
      "(X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36",
      "Chrome · Linux",
      false,
    ],
  ])("reads %s as %s", (userAgent, label, mobile) => {
    expect(summarizeUserAgent(`${MOZILLA} ${userAgent}`)).toEqual({ label, mobile })
  })

  it("keeps whichever half it can name", () => {
    expect(summarizeUserAgent("curl/8.7.1")).toEqual({ label: null, mobile: false })
    expect(summarizeUserAgent("SomeApp/1.0 (Windows NT 10.0)")).toEqual({
      label: "Windows",
      mobile: false,
    })
  })

  it("has nothing to say without a user agent", () => {
    expect(summarizeUserAgent(null)).toEqual({ label: null, mobile: false })
    expect(summarizeUserAgent("")).toEqual({ label: null, mobile: false })
  })
})

describe("sortSessions", () => {
  it("puts the current browser first, then the most recently used", () => {
    const sessions = [
      { id: "a", updatedAt: "2026-11-20T00:00:00.000Z" },
      { id: "current", updatedAt: "2026-11-01T00:00:00.000Z" },
      { id: "b", updatedAt: new Date("2026-12-01T00:00:00.000Z") },
    ]

    expect(sortSessions(sessions, "current").map((session) => session.id)).toEqual([
      "current",
      "b",
      "a",
    ])
  })
})

describe("daysSinceLastActive", () => {
  // Local times, so the counts hold in whatever zone the tests run.
  const now = new Date(2026, 11, 2, 9, 30)

  it("counts calendar days, not 24-hour spans", () => {
    expect(daysSinceLastActive(new Date(2026, 11, 2, 0, 5), now, false)).toBe(0)
    // Late last night is yesterday, though fewer than 24 hours ago.
    expect(daysSinceLastActive(new Date(2026, 11, 1, 23, 50), now, false)).toBe(1)
    expect(daysSinceLastActive(new Date(2026, 10, 28, 12, 0), now, false)).toBe(4)
  })

  it("counts the current browser as active today, however stale its record", () => {
    expect(daysSinceLastActive(new Date(2026, 10, 30, 8, 0), now, true)).toBe(0)
  })

  it("reads a time ahead of the clock as today", () => {
    expect(daysSinceLastActive(new Date(2026, 11, 4, 8, 0), now, false)).toBe(0)
  })
})
