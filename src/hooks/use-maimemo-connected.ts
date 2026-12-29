import type { ConnectedAppStates } from "@/utils/connected-apps/action-settings"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { useEffect } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { authClient } from "@/utils/auth/auth-client"
import { isMaimemoConnectionUsable } from "@/utils/connected-apps/maimemo/connection"
import { orpc } from "@/utils/orpc/client"

const STATUS_INPUT = {}

export interface MaimemoConnectedOptions {
  /** Whether to read it at all: false where nothing needs it yet. */
  enabled?: boolean
  /**
   * Read it again whenever the page gets focus or comes into view, fresh or
   * not: the reader connects on the website, in another tab, and comes back.
   */
  refetchOnReturn?: boolean
}

/**
 * Whether the reader's Read Frog account has Maimemo connected, with the
 * scope saving needs: true or false once known, undefined while it is being
 * read. A reader who is signed out has no connection. A read that fails
 * counts as not connected, unless an earlier one answered: that answer stands.
 */
export function useMaimemoConnected({
  enabled = true,
  refetchOnReturn = false,
}: MaimemoConnectedOptions = {}): boolean | undefined {
  const { data: session, isPending: isSessionPending } = authClient.useSession()
  const userId = session?.user?.id
  const queryClient = useQueryClient()
  const query = useQuery(
    orpc.maimemoConnection.status.queryOptions({
      input: STATUS_INPUT,
      // Per account, so a sign-in or an account switch never shows another
      // account's (suffixing keeps `.key()` prefix-matching).
      queryKey: [
        ...orpc.maimemoConnection.status.queryKey({ input: STATUS_INPUT }),
        userId ?? "guest",
      ],
      enabled: enabled && !isSessionPending && userId !== undefined,
      retry: false,
      staleTime: refetchOnReturn ? 0 : 60_000,
      refetchOnWindowFocus: refetchOnReturn ? "always" : false,
      meta: { suppressToast: true },
    }),
  )

  // React Query reads again when the page comes into view. Focus alone, as
  // when another window was in front of this one, needs its own listener.
  useEffect(() => {
    if (!refetchOnReturn) return undefined
    const refetch = () => {
      void queryClient.refetchQueries(
        { queryKey: orpc.maimemoConnection.status.key(), type: "active" },
        { cancelRefetch: false },
      )
    }
    window.addEventListener("focus", refetch)
    return () => window.removeEventListener("focus", refetch)
  }, [queryClient, refetchOnReturn])

  if (isSessionPending) return undefined
  if (userId === undefined) return false
  if (query.data) return isMaimemoConnectionUsable(query.data)
  return query.isError ? false : undefined
}

/**
 * Which apps are connected, for what a page shows: Anki from the settings,
 * Maimemo from the account. Until the account answers, `maimemoWhileUnknown`
 * stands in for Maimemo.
 */
export function useConnectedAppStates({
  maimemoWhileUnknown = false,
  ...options
}: MaimemoConnectedOptions & { maimemoWhileUnknown?: boolean } = {}): ConnectedAppStates {
  const apps = useAtomValue(configFieldsAtomMap.connectedApps)
  const maimemo = useMaimemoConnected(options)
  return { anki: apps.anki.connected, maimemo: maimemo ?? maimemoWhileUnknown }
}
