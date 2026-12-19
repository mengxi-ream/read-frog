import type { MasteryPoint, StreakWeekDay } from "./review-stats"
import { getStudyDate } from "@read-frog/definitions"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { getQueriesStatus, useReviewSession } from "@/hooks/use-review-due-count"
import { orpc } from "@/utils/orpc/client"
import {
  expandMastery,
  getMasteredThisWeek,
  getProgressStartDate,
  getReviewDates,
  getReviewStreak,
  getStreakWeek,
  getTodayActivity,
  sampleDailyTotals,
} from "./review-stats"

export interface ReviewProgress {
  status: "guest" | "loading" | "error" | "ready"
  /** `status` for `stats.activity` alone: enough for today's answers, the streak and the week. */
  activityStatus: "guest" | "loading" | "error" | "ready"
  /** Answers today across every notebase: Again, then Good, counts twice. */
  answersToday: number
  minutesToday: number
  streak: number
  week: StreakWeekDay[]
  /** Mastered cards now, as the website counts them (recall 90% likely 21 days on). */
  mastered: number
  masteredThisWeek: number
  /** The mastered cards since sign-up, sampled for the chart. */
  masteryPoints: MasteryPoint[]
  /** The goal set on the website's home page, or null for none. */
  masteryGoal: number | null
  /** Days of reviews the largest overdue backlog fills; 0 when none is listed. */
  backlogDays: number
  refetch: () => void
}

const STUDY_DATE_RECHECK_MS = 60_000

/** Today's study date, moving on at 04:00 while the panel stays open. */
function useStudyDate(timezone: string): string {
  const [today, setToday] = useState(() => getStudyDate(Date.now(), timezone))

  useEffect(() => {
    const recheck = () => setToday(getStudyDate(Date.now(), timezone))
    recheck()
    const intervalId = setInterval(recheck, STUDY_DATE_RECHECK_MS)
    return () => clearInterval(intervalId)
  }, [timezone])

  return today
}

/**
 * Where the user stands, from the same routes and the same window as the website's progress cards:
 * the account's first study day (or a week back) to today's study date, in the account's time zone.
 */
export function useReviewProgress({
  refetchInterval,
}: { refetchInterval?: number } = {}): ReviewProgress {
  const session = useReviewSession({ freshTimezone: true })
  const { user, timezone } = session
  const userKey = user?.id ?? "guest"
  const today = useStudyDate(timezone)
  const joinedOn = user ? getStudyDate(new Date(user.createdAt), timezone) : today
  const input = { from: getProgressStartDate(joinedOn, today), to: today, timezone }
  const queryRules = {
    enabled: session.status === "ready",
    retry: false,
    staleTime: 60_000,
    refetchInterval,
    meta: { suppressToast: true },
  }

  const activity = useQuery(
    orpc.stats.activity.queryOptions({
      input,
      queryKey: [...orpc.stats.activity.queryKey({ input }), userKey],
      ...queryRules,
    }),
  )
  const growth = useQuery(
    orpc.stats.srsMemoryGrowth.queryOptions({
      input,
      queryKey: [...orpc.stats.srsMemoryGrowth.queryKey({ input }), userKey],
      ...queryRules,
    }),
  )
  const goal = useQuery(
    orpc.masteryGoal.get.queryOptions({
      queryKey: [...orpc.masteryGoal.get.queryKey(), userKey],
      ...queryRules,
    }),
  )
  const backlogInput = { timezone }
  const backlog = useQuery(
    orpc.stats.backlogStats.queryOptions({
      input: backlogInput,
      queryKey: [...orpc.stats.backlogStats.queryKey({ input: backlogInput }), userKey],
      ...queryRules,
    }),
  )

  const reviewDates = activity.data ? getReviewDates(activity.data) : new Set<string>()
  const todayActivity = activity.data
    ? getTodayActivity(activity.data, today)
    : { answers: 0, durationMs: 0 }
  const masteryDaily = growth.data ? expandMastery(input, growth.data) : []

  // The goal and the backlog only add to the page: without them it still shows.
  const isReady = session.status === "ready"
  const status = isReady ? getQueriesStatus([activity, growth]) : session.status
  const activityStatus = isReady ? getQueriesStatus([activity]) : session.status

  return {
    status,
    activityStatus,
    answersToday: todayActivity.answers,
    minutesToday: Math.round(todayActivity.durationMs / 60_000),
    streak: getReviewStreak(reviewDates, today),
    week: getStreakWeek(reviewDates, today),
    mastered: masteryDaily.at(-1)?.total ?? 0,
    masteredThisWeek: growth.data
      ? getMasteredThisWeek(masteryDaily, growth.data.baseTotal, today)
      : 0,
    masteryPoints: sampleDailyTotals(masteryDaily),
    masteryGoal: goal.data?.target ?? null,
    backlogDays: Math.floor(
      Math.max(0, ...Object.values(backlog.data ?? {}).map((item) => item.backlogDays)),
    ),
    refetch: () => {
      if (!isReady) {
        session.refetch()
        return
      }
      void activity.refetch()
      void growth.refetch()
    },
  }
}
