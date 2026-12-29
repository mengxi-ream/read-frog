import type { ActivityStatsOutput, SrsMemoryGrowthStatsOutput } from "@read-frog/api-contract"
import { listStatsDates } from "@read-frog/definitions"

// The website's progress cards (apps/www components/progress and components/charts), ported so
// the panel shows the numbers the website's home page shows.

/** A new account still gets a week of chart, so the line has somewhere to go. */
const MIN_PROGRESS_DAYS = 7
/** The most points the mastery chart draws. */
const MAX_CHART_POINTS = 60

/** `YYYY-MM-DD` moved by whole days, read and written in UTC so no time zone shifts it. */
export function addCalendarDays(date: string, amount: number): string {
  const day = new Date(`${date}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + amount)
  return day.toISOString().slice(0, 10)
}

/** The first day the progress covers: sign-up, or a week before `today` for a newer account. */
export function getProgressStartDate(joinedOn: string, today: string): string {
  const weekStart = addCalendarDays(today, -(MIN_PROGRESS_DAYS - 1))
  return joinedOn < weekStart ? joinedOn : weekStart
}

/** The study dates with a review, the activity's days. */
export function getReviewDates(activity: ActivityStatsOutput): Set<string> {
  return new Set(activity.srs.daily.map((day) => day.date))
}

/**
 * Consecutive days with at least one review, ending today. Until today has a review the streak
 * is still alive and ends yesterday instead.
 */
export function getReviewStreak(reviewDates: ReadonlySet<string>, today: string): number {
  let date = reviewDates.has(today) ? today : addCalendarDays(today, -1)
  let count = 0
  while (reviewDates.has(date)) {
    count += 1
    date = addCalendarDays(date, -1)
  }
  return count
}

export interface StreakWeekDay {
  date: string
  reviewed: boolean
  isToday: boolean
  isFuture: boolean
}

/** Monday through Sunday of the week that holds `today`. */
export function getStreakWeek(reviewDates: ReadonlySet<string>, today: string): StreakWeekDay[] {
  // getUTCDay counts from Sunday; shift it so Monday is 0.
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7
  const monday = addCalendarDays(today, -weekday)
  return Array.from({ length: 7 }, (_, offset) => {
    const date = addCalendarDays(monday, offset)
    return {
      date,
      reviewed: reviewDates.has(date),
      isToday: date === today,
      isFuture: date > today,
    }
  })
}

/** Today's answers and the time spent on them. An answer is a grade: Again, then Good, is two. */
export function getTodayActivity(activity: ActivityStatsOutput, today: string) {
  const day = activity.srs.daily.find((item) => item.date === today)
  return { answers: day?.answers ?? 0, durationMs: day?.durationMs ?? 0 }
}

export interface MasteryPoint {
  date: string
  total: number
}

/** The mastered cards at the end of every day from `from` to `to`, from the sparse deltas. */
export function expandMastery(
  range: { from: string; to: string },
  growth: SrsMemoryGrowthStatsOutput,
): MasteryPoint[] {
  const deltasByDate = new Map(growth.daily.map((item) => [item.date, item.delta]))
  let total = growth.baseTotal
  return listStatsDates(range, growth.daily).map((date) => {
    total += deltasByDate.get(date) ?? 0
    return { date, total }
  })
}

/**
 * Cards mastered since this week began (Monday), against the total at the end of Sunday, or the
 * total before the account's first day for an account newer than the week.
 */
export function getMasteredThisWeek(
  points: readonly MasteryPoint[],
  baseTotal: number,
  today: string,
): number {
  const last = points.at(-1)
  if (!last) return 0
  const monday = getStreakWeek(new Set(), today)[0]!.date
  const before = addCalendarDays(monday, -1)
  const startTotal = points.find((point) => point.date === before)?.total ?? baseTotal
  return last.total - startTotal
}

/**
 * At most `maxPoints` of the daily totals, evenly spaced back from the last day and always keeping
 * the first, so a long history draws as a smooth curve. The totals are cumulative, so a kept day's
 * total is exact.
 */
export function sampleDailyTotals(
  points: readonly MasteryPoint[],
  maxPoints = MAX_CHART_POINTS,
): MasteryPoint[] {
  if (points.length <= maxPoints) return [...points]
  const step = Math.ceil((points.length - 1) / (maxPoints - 1))
  const sampled: MasteryPoint[] = []
  for (let index = points.length - 1; index > 0; index -= step) {
    sampled.push(points[index]!)
  }
  sampled.push(points[0]!)
  return sampled.reverse()
}

/**
 * A 0-based y scale with round ticks that clears both the highest total and the goal, with a
 * little headroom so neither sits on the top edge.
 */
export function getCumulativeScale(maxTotal: number, goal: number | null) {
  const top = Math.max(maxTotal, goal ?? 0, 4) * 1.1
  const rawStep = top / 5
  const magnitude = 10 ** Math.floor(Math.log10(rawStep))
  // Counts are whole, so 2.5 only once it multiplies out to an integer (25, 250, …).
  const factors = magnitude >= 10 ? [1, 2, 2.5, 5, 10] : [1, 2, 5, 10]
  const step = Math.max(
    1,
    factors.map((factor) => factor * magnitude).find((value) => value >= rawStep)!,
  )
  const tickCount = Math.ceil(top / step)
  return {
    max: step * tickCount,
    ticks: Array.from({ length: tickCount + 1 }, (_, index) => index * step),
  }
}
