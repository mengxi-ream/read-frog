import type { GiftStatus } from "@read-frog/api-contract"
import { useQuery } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { authClient } from "@/utils/auth/auth-client"
import { orpc } from "@/utils/orpc/client"
import { giftDialogHoldsWhatsNew, giftDialogOpenedThisLoadAtom } from "./gift-state"

export interface GiftStatusResult {
  /** Undefined for a guest, while loading, or when the request failed. */
  status: GiftStatus | undefined
  /** True until it is settled whether there is a status to go on. */
  isPending: boolean
  /** The request failed and there is no earlier status to fall back on. */
  isError: boolean
}

/**
 * The signed-in member's gift slots, shared by the sidebar entry, the dialog and the page.
 * Scoped by user id like `useHostedAiStatus`, so a different sign-in never sees the previous
 * account's links; `orpc.gift.key()` invalidation still matches by prefix.
 */
export function useGiftStatus(): GiftStatusResult {
  const { data: session, isPending: isSessionPending } = authClient.useSession()
  const userId = session?.user?.id
  const query = useQuery(
    orpc.gift.status.queryOptions({
      queryKey: [...orpc.gift.status.queryKey(), userId ?? "guest"],
      enabled: userId !== undefined,
      retry: false,
      staleTime: 60_000,
      meta: { suppressToast: true },
    }),
  )

  return {
    status: userId === undefined ? undefined : query.data,
    // A disabled query stays pending forever, so a guest is settled as soon as the session is.
    isPending: isSessionPending || (userId !== undefined && query.isPending),
    isError: userId !== undefined && query.isError && query.data === undefined,
  }
}

/** See `giftDialogHoldsWhatsNew`. */
export function useGiftDialogHoldsWhatsNew(): boolean {
  const { status, isPending } = useGiftStatus()
  const openedThisLoad = useAtomValue(giftDialogOpenedThisLoadAtom)
  return giftDialogHoldsWhatsNew({ isPending, status, openedThisLoad })
}
