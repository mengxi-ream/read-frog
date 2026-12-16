import type { ConnectedAppProbeResult } from "@/utils/connected-apps/types"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"
import { sendMessage } from "@/utils/message"

export const ANKI_STATUS_QUERY_KEY = ["connectedApps", "ankiStatus"] as const

interface AnkiConnection {
  url: string
  secretKey?: string
}

/**
 * Whether a connected Anki answers at the stored address, with the stored
 * key: asked when the card shows, and again whenever the reader comes back to
 * the page. It is only shown. `connected` keeps meaning that Anki was set up,
 * which syncs: an Anki that is closed on this computer disconnects no other.
 * Undefined until the first answer, and while not connected.
 */
export function useAnkiStatus(
  connection: AnkiConnection | null,
): ConnectedAppProbeResult | undefined {
  const queryClient = useQueryClient()
  const enabled = connection !== null
  const url = connection?.url ?? ""
  const secretKey = connection?.secretKey ?? ""
  const query = useQuery({
    queryKey: [...ANKI_STATUS_QUERY_KEY, url, secretKey],
    queryFn: async (): Promise<ConnectedAppProbeResult> => {
      const result = await sendMessage("probeConnectedApp", {
        app: "anki",
        url,
        ...(secretKey && { secretKey }),
      })
      return result
    },
    enabled,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    meta: { suppressToast: true },
  })

  // React Query asks again when the page comes into view. Focus alone, as
  // when another window was in front of this one, needs its own listener.
  useEffect(() => {
    if (!enabled) return undefined
    const refetch = () => {
      void queryClient.refetchQueries(
        { queryKey: ANKI_STATUS_QUERY_KEY, type: "active" },
        { cancelRefetch: false },
      )
    }
    window.addEventListener("focus", refetch)
    return () => window.removeEventListener("focus", refetch)
  }, [queryClient, enabled])

  return enabled ? query.data : undefined
}
