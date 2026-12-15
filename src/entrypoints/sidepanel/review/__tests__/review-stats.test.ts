import { describe, expect, it } from "vitest"
import {
  addCalendarDays,
  expandMastery,
  getCumulativeScale,
  getMasteredThisWeek,
  getProgressStartDate,
  getReviewStreak,
  getStreakWeek,
  getTodayActivity,
  sampleDailyTotals,
} from "../review-stats"

describe("review stats", () => {
  it("moves calendar dates across months and years", () => {
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01")
    expect(addCalendarDays("2026-03-01", -1)).toBe("2026-02-28")
  })

  it("starts the progress at sign-up, or a week back for a newer account", () => {
    expect(getProgressStartDate("2026-08-03", "2026-12-17")).toBe("2026-08-03")
    expect(getProgressStartDate("2026-12-15", "2026-12-17")).toBe("2026-12-11")
  })

  it("counts the streak through today once today has a review, and through yesterday until then", () => {
    const dates = new Set(["2026-12-14", "2026-12-15", "2026-12-16"])
    expect(getReviewStreak(dates, "2026-12-17")).toBe(3)
    expect(getReviewStreak(new Set([...dates, "2026-12-17"]), "2026-12-17")).toBe(4)
    expect(getReviewStreak(new Set(["2026-12-14"]), "2026-12-17")).toBe(0)
  })

  it("lays the week out Monday to Sunday around today", () => {
    // 2026-12-17 is a Thursday.
    const week = getStreakWeek(new Set(["2026-12-14", "2026-12-17"]), "2026-12-17")
    expect(week.map((day) => day.date)).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ])
    expect(week.map((day) => day.reviewed)).toEqual([true, false, false, true, false, false, false])
    expect(week.findIndex((day) => day.isToday)).toBe(3)
    expect(week.filter((day) => day.isFuture)).toHaveLength(3)
  })

  it("reads today's answers and time, and nothing for a day without", () => {
    const activity = {
      srs: { learnedCards: 0, daily: [{ date: "2026-12-17", answers: 18, durationMs: 540_000 }] },
      notebase: { daily: [] },
    }
    expect(getTodayActivity(activity, "2026-12-17")).toEqual({ answers: 18, durationMs: 540_000 })
    expect(getTodayActivity(activity, "2026-12-18")).toEqual({ answers: 0, durationMs: 0 })
  })

  it("turns the sparse deltas into a total for every day, and this week's change", () => {
    const range = { from: "2026-12-12", to: "2026-12-17" }
    const growth = {
      baseTotal: 100,
      daily: [
        { date: "2026-12-13", delta: 4 },
        { date: "2026-12-15", delta: -1 },
        { date: "2026-12-17", delta: 3 },
      ],
    }
    const points = expandMastery(range, growth)
    expect(points.map((point) => point.total)).toEqual([100, 104, 104, 103, 103, 106])
    // Sunday 2026-12-13 ended at 104.
    expect(getMasteredThisWeek(points, growth.baseTotal, "2026-12-17")).toBe(2)
    // An account newer than the week counts from before its first day.
    expect(getMasteredThisWeek(points.slice(3), 103, "2026-12-17")).toBe(3)
  })

  it("draws at most 60 points, keeping the first and the last day", () => {
    const points = Array.from({ length: 200 }, (_, index) => ({
      date: addCalendarDays("2026-01-01", index),
      total: index,
    }))
    const sampled = sampleDailyTotals(points)
    expect(sampled.length).toBeLessThanOrEqual(60)
    expect(sampled[0]).toEqual(points[0])
    expect(sampled.at(-1)).toEqual(points.at(-1))
  })

  it("scales from 0 in round steps above both the highest total and the goal", () => {
    expect(getCumulativeScale(146, 200)).toEqual({ max: 250, ticks: [0, 50, 100, 150, 200, 250] })
    expect(getCumulativeScale(0, null).ticks[0]).toBe(0)
  })
})
