import { useQuery } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { lastMangaAccessAtom } from "@/utils/atoms/manga-access"
import { authClient } from "@/utils/auth/auth-client"
import { sendMessage } from "@/utils/message"

/**
 * Whether the server lets the account use manga translation; only then does a page show anything of
 * it. The last answer in this browser stands until the new one is in, `isPending` until then.
 */
export function useMangaAccess() {
  const { data: session, isPending: isSessionPending } = authClient.useSession()
  const last = useAtomValue(lastMangaAccessAtom)
  const { data, isPending } = useQuery({
    // An answer is one account's, and the page stays open while another logs in.
    queryKey: ["mangaAccess", session?.user?.id],
    // `fresh`: someone the server has let in since it refused them comes to a settings page to see.
    queryFn: () => sendMessage("getMangaAccess", { fresh: true }),
    enabled: !isSessionPending,
    staleTime: 60_000,
    meta: { suppressToast: true },
  })
  return { allowed: data ?? last, isPending }
}

/**
 * How many pages the account has left, which manga and pictures both take from; asked for only
 * where it is let in and logged in.
 */
export function useMangaUsage() {
  const { data: session } = authClient.useSession()
  const { allowed } = useMangaAccess()
  const userId = session?.user?.id
  return useQuery({
    queryKey: ["mangaUsage", userId],
    queryFn: () => sendMessage("fetchMangaUsage"),
    enabled: userId !== undefined && allowed,
    staleTime: 60_000,
    meta: { suppressToast: true },
  })
}
