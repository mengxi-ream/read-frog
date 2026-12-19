import { canonicalTimeZone, getStudyDate } from "@read-frog/definitions"
import { useQuery } from "@tanstack/react-query"
import { authClient, uncachedAuthFetch } from "@/utils/auth/auth-client"
import { orpc } from "@/utils/orpc/client"

export interface ReviewDue {
  /**
   * `guest` when signed out; `loading` until both queries have data; `error` when the session
   * request or a query fails with nothing to show (a refresh that fails keeps the last data,
   * still `ready`).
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

/** `zone` as Intl names it, or null when it isn't one `getStudyDate` can count days in. */
function usableTimeZone(zone: unknown): string | null {
  if (typeof zone !== "string") return null
  const canonical = canonicalTimeZone(zone)
  if (canonical === null) return null
  // Chrome's Intl takes "Factory", which Temporal, and so getStudyDate, refuses.
  try {
    getStudyDate(0, canonical)
  } catch {
    return null
  }
  return canonical
}

/**
 * The time zone the website counts the user's days in: the account's, set on the website (which
 * fills it in from the first browser that visits); while it has none, this browser's; and UTC, as
 * on the website, when neither is a zone Intl and Temporal know. A browser with no zone set up
 * reports "Etc/Unknown" or none, and getStudyDate would throw on it during render.
 */
export function getReviewTimezone(accountZone: unknown, browserZone: unknown): string {
  return usableTimeZone(accountZone) ?? usableTimeZone(browserZone) ?? "UTC"
}

/** The account's zone on a session's user. The auth client's types leave it out. */
function readAccountZone(user: unknown): unknown {
  return typeof user === "object" && user !== null && "timezone" in user ? user.timezone : undefined
}

/**
 * `ready` with a user; `guest` when signed out. better-auth leaves the session null when its
 * request fails, as when signed out; only a 401 means signed out, so another failure is `error`.
 */
export function getSessionStatus(session: {
  hasUser: boolean
  isPending: boolean
  error: { status: number } | null
}): "loading" | "guest" | "error" | "ready" {
  if (session.isPending) return "loading"
  if (session.hasUser) return "ready"
  return session.error && session.error.status !== 401 ? "error" : "guest"
}

const ACCOUNT_ZONE_RECHECK_MS = 5 * 60_000

async function fetchAccountZone(): Promise<string | null> {
  const { data, error } = await authClient.$fetch("/get-session", {
    method: "GET",
    customFetchImpl: uncachedAuthFetch,
  })
  if (error) throw new Error(error.message || error.statusText || `HTTP ${error.status}`)
  const zone =
    typeof data === "object" && data !== null && "user" in data
      ? readAccountZone(data.user)
      : undefined
  return typeof zone === "string" ? zone : null
}

export interface ReviewSession {
  user: NonNullable<ReturnType<typeof authClient.useSession>["data"]>["user"] | undefined
  status: "loading" | "guest" | "error" | "ready"
  /** The zone to count the user's days in (`getReviewTimezone`). */
  timezone: string
  refetch: () => void
}

/**
 * The session the review hooks load for, and the zone they count days in.
 *
 * `useSession` answers from the background's auth cache, which keeps it for a day and never
 * clears on a zone change made on the website. With `freshTimezone`, the account's zone is read
 * again past that cache every five minutes, about as soon as the website itself catches up. It
 * is a request of its own, so a popover on every page leaves it off.
 */
export function useReviewSession({ freshTimezone }: { freshTimezone: boolean }): ReviewSession {
  const session = authClient.useSession()
  const user = session.data?.user
  const status = getSessionStatus({
    hasUser: user !== undefined,
    isPending: session.isPending,
    error: session.error,
  })
  const freshZone = useQuery({
    queryKey: ["reviewAccountZone", user?.id ?? "guest"],
    queryFn: fetchAccountZone,
    enabled: freshTimezone && status === "ready",
    retry: false,
    staleTime: ACCOUNT_ZONE_RECHECK_MS,
    refetchInterval: ACCOUNT_ZONE_RECHECK_MS,
    meta: { suppressToast: true },
  })

  return {
    user,
    status,
    timezone: getReviewTimezone(
      freshTimezone && freshZone.data !== undefined ? freshZone.data : readAccountZone(user),
      new Intl.DateTimeFormat().resolvedOptions().timeZone,
    ),
    refetch: () => {
      void session.refetch()
    },
  }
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
 * `freshTimezone` is `useReviewSession`'s.
 */
export function useReviewDue({
  refetchInterval,
  freshTimezone = true,
}: { refetchInterval?: number; freshTimezone?: boolean } = {}): ReviewDue {
  const session = useReviewSession({ freshTimezone })
  // Both queries are per user, so a sign-in or account switch never shows another account's
  // count (suffixing keeps `.key()` invalidation prefix-matching).
  const userKey = session.user?.id ?? "guest"
  const queryRules = {
    enabled: session.status === "ready",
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
  const statsInput = { timezone: session.timezone }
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
    session.status === "ready" ? getQueriesStatus([notebases, stats]) : session.status

  return {
    status,
    ...due,
    notebaseCount: notebases.data?.length ?? 0,
    awakeNotebaseCount,
    refetch: () => {
      if (session.status !== "ready") {
        session.refetch()
        return
      }
      void notebases.refetch()
      void stats.refetch()
    },
  }
}

/**
 * `useReviewDue`'s count alone: 0 for guests, while loading and when a first load fails. It runs
 * in the popover on every page, so it keeps to the cached session's zone.
 */
export function useReviewDueCount() {
  return useReviewDue({ freshTimezone: false }).count
}
