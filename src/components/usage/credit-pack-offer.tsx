import type { CreditPackId, CreditPackOffer } from "@read-frog/api-contract"
import { useQuery } from "@tanstack/react-query"
import { useResolvedAccountPlan } from "@/components/user-account-menu/shared"
import { authClient } from "@/utils/auth/auth-client"
import { openInNewTab } from "@/utils/navigation"
import { orpc } from "@/utils/orpc/client"

/**
 * Whether the account may buy this credit pack now, and if not, why not. Asked only on a paid
 * plan, since no other account can buy one, and only when `enabled`. Undefined until it is read,
 * and when it can't be, as from a server that predates credit packs.
 *
 * Keyed by user, as the plan is (`useAccountPlanQuery`), and read again when the page comes back
 * into view: someone who upgrades to Ultra or pays an overdue renewal on the website returns to a
 * page that would not yet offer them the pack.
 */
export function useCreditPackOffer(
  pack: CreditPackId,
  { enabled = true }: { enabled?: boolean } = {},
): CreditPackOffer | undefined {
  const { data: session } = authClient.useSession()
  const plan = useResolvedAccountPlan()
  const { data } = useQuery(
    orpc.billing.listCreditPacks.queryOptions({
      queryKey: [...orpc.billing.listCreditPacks.queryKey(), session?.user?.id ?? "guest"],
      enabled: enabled && (plan === "pro" || plan === "ultra"),
      retry: false,
      staleTime: 60_000,
      refetchOnWindowFocus: "always",
      meta: { suppressToast: true },
    }),
  )
  return enabled ? data?.packs.find((offer) => offer.id === pack) : undefined
}

/** What a usage group offers beside its title, as a link: the bars stay the group's content. */
export function UsageGroupLink({ label, url }: { label: string; url: string }) {
  return (
    <button
      type="button"
      className="shrink-0 text-[13px] leading-5 text-foreground underline decoration-border underline-offset-3 hover:decoration-foreground focus-visible:rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      onClick={() => void openInNewTab(url)}
    >
      {label}
    </button>
  )
}
