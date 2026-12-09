import { useQuery } from "@tanstack/react-query"
import { authClient } from "@/utils/auth/auth-client"
import { orpc } from "@/utils/orpc/client"

/**
 * Today's cards across the user's awake notebases: the number the website's Start review shows.
 * Like the website, it adds up `srs.scheduleStatusStats` over the notebases `notebase.list` gives
 * a null `srsSleepingAt`, so sleeping notebases are left out of both. Like the queue, it counts one
 * card per note at a time. 0 for guests, while loading and on errors.
 */
export function useReviewDueCount() {
  const { data: session, isPending: isSessionPending } = authClient.useSession()
  const userId = session?.user?.id
  // Both queries are per user, so a sign-in or account switch never shows another account's
  // count (suffixing keeps `.key()` invalidation prefix-matching).
  const userKey = userId ?? "guest"
  const queryRules = {
    enabled: !isSessionPending && userId !== undefined,
    retry: false,
    staleTime: 60_000,
    meta: { suppressToast: true },
  }
  const listInput = {}
  const { data: notebases } = useQuery(
    orpc.notebase.list.queryOptions({
      input: listInput,
      queryKey: [...orpc.notebase.list.queryKey({ input: listInput }), userKey],
      ...queryRules,
    }),
  )
  const statsInput = { timezone: new Intl.DateTimeFormat().resolvedOptions().timeZone }
  const { data: statsByNotebaseId } = useQuery(
    orpc.srs.scheduleStatusStats.queryOptions({
      input: statsInput,
      queryKey: [...orpc.srs.scheduleStatusStats.queryKey({ input: statsInput }), userKey],
      ...queryRules,
    }),
  )

  let count = 0
  for (const notebase of notebases ?? []) {
    const stats = notebase.srsSleepingAt === null ? statsByNotebaseId?.[notebase.id] : undefined
    if (stats) {
      count += stats.new + stats.learning + stats.review
    }
  }
  return count
}
