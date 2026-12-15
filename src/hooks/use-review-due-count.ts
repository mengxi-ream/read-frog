import { canonicalTimeZone } from "@read-frog/definitions"
import { useQuery } from "@tanstack/react-query"
import { authClient } from "@/utils/auth/auth-client"
import { orpc } from "@/utils/orpc/client"

export interface ReviewDue {
  /**
   * `guest` for no session; `loading` until both queries have data; `error` when one fails with
   * none (a refresh that fails keeps the last data, still `ready`).
   */
  status: "guest" | "loading" | "error" | "ready"
  /** Cards to review today, the sum of the three below. */
  count: number
  new: number
  learning: number
  review: number
  /** The user's notebases, and those of them that are awake (not put to sleep). */
  notebaseCount: number
  awakeNotebaseCount: number
  refetch: () => void
}

/**
 * The time zone the website counts the user's days in: the account's, set on the website (which
 * fills it in from the first browser that visits), or this browser's while the account has none
 * or one Intl doesn't know. The session carries it, though the auth client's types don't say so.
 */
export function getReviewTimezone(user: unknown): string {
  const account =
    typeof user === "object" && user !== null && "timezone" in user ? user.timezone : undefined
  return (
    (typeof account === "string" ? canonicalTimeZone(account) : null) ??
    new Intl.DateTimeFormat().resolvedOptions().timeZone
  )
}

/**
 * `error` only for a query with nothing to show. A refetch that fails keeps the data it had, so
 * the numbers on screen stay until the next fetch instead of giving way to an error.
 */
export function getQueriesStatus(
  queries: readonly { data: unknown; isError: boolean }[],
): "error" | "ready" | "loading" {
  if (queries.some((query) => query.isError && query.data === undefined)) return "error"
  return queries.every((query) => query.data !== undefined) ? "ready" : "loading"
}

/**
 * Today's cards across the user's awake notebases: the number the website's Start review shows.
 * Like the website, it adds up `srs.scheduleStatusStats` over the notebases `notebase.list` gives
 * a null `srsSleepingAt`, so sleeping notebases are left out of both. Like the queue, it counts one
 * card per note at a time. Counts are 0 for guests, while loading and when a first load fails; a
 * refetch that fails keeps the last counts, still `ready`.
 *
 * `refetchInterval` keeps an open side panel current while the user reviews in another tab.
 */
export function useReviewDue({ refetchInterval }: { refetchInterval?: number } = {}): ReviewDue {
  const { data: session, isPending: isSessionPending } = authClient.useSession()
  const user = session?.user
  const userId = user?.id
  // Both queries are per user, so a sign-in or account switch never shows another account's
  // count (suffixing keeps `.key()` invalidation prefix-matching).
  const userKey = userId ?? "guest"
  const queryRules = {
    enabled: !isSessionPending && userId !== undefined,
    retry: false,
    staleTime: 60_000,
    refetchInterval,
    meta: { suppressToast: true },
  }
  const listInput = {}
  const notebases = useQuery(
    orpc.notebase.list.queryOptions({
      input: listInput,
      queryKey: [...orpc.notebase.list.queryKey({ input: listInput }), userKey],
      ...queryRules,
    }),
  )
  const statsInput = { timezone: getReviewTimezone(user) }
  const stats = useQuery(
    orpc.srs.scheduleStatusStats.queryOptions({
      input: statsInput,
      queryKey: [...orpc.srs.scheduleStatusStats.queryKey({ input: statsInput }), userKey],
      ...queryRules,
    }),
  )

  const due = { count: 0, new: 0, learning: 0, review: 0 }
  let awakeNotebaseCount = 0
  for (const notebase of notebases.data ?? []) {
    if (notebase.srsSleepingAt !== null) continue
    awakeNotebaseCount += 1
    const counts = stats.data?.[notebase.id]
    if (counts) {
      due.new += counts.new
      due.learning += counts.learning
      due.review += counts.review
    }
  }
  due.count = due.new + due.learning + due.review

  const status: ReviewDue["status"] =
    !isSessionPending && userId === undefined ? "guest" : getQueriesStatus([notebases, stats])

  return {
    status,
    ...due,
    notebaseCount: notebases.data?.length ?? 0,
    awakeNotebaseCount,
    refetch: () => {
      void notebases.refetch()
      void stats.refetch()
    },
  }
}

/** `useReviewDue`'s count alone: 0 for guests, while loading and when a first load fails. */
export function useReviewDueCount() {
  return useReviewDue().count
}
