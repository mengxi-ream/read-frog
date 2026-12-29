// @vitest-environment jsdom
import type { BillingListCreditPacksOutput } from "@read-frog/api-contract"
import type { ReactNode } from "react"
import type { Plan } from "@/components/badges/plan-badge"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useCreditPackOffer } from "../credit-pack-offer"

const state = vi.hoisted(() => ({
  plan: undefined as Plan | null | undefined,
  listCreditPacks: vi.fn<() => Promise<BillingListCreditPacksOutput>>(),
}))

vi.mock("@/components/user-account-menu/shared", () => ({
  useResolvedAccountPlan: () => state.plan,
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "user-1" } }, isPending: false }) },
}))

vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    billing: {
      listCreditPacks: {
        queryKey: () => ["billing", "listCreditPacks"],
        queryOptions: (options: Record<string, unknown>) => ({
          queryFn: () => state.listCreditPacks(),
          ...options,
        }),
      },
    },
  },
}))

const OFFERS: BillingListCreditPacksOutput = {
  packs: [
    { id: "aiCredit", buyable: true, blockedReason: null, balance: null },
    { id: "subtitleMinutes", buyable: false, blockedReason: "ultraRequired", balance: null },
  ],
  planEndsAt: null,
}

function renderOffer(pack: "aiCredit" | "subtitleMinutes", enabled?: boolean) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return { ...renderHook(() => useCreditPackOffer(pack, { enabled }), { wrapper }), queryClient }
}

describe("useCreditPackOffer", () => {
  beforeEach(() => {
    state.listCreditPacks.mockReset().mockResolvedValue(OFFERS)
  })

  it.each([
    ["a Free account", "free"],
    ["a guest", null],
    ["a plan still loading", undefined],
  ] as const)("doesn't ask for %s: only a paid plan can buy a pack", async (_, plan) => {
    state.plan = plan

    const { result } = renderOffer("aiCredit")

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(result.current).toBeUndefined()
    expect(state.listCreditPacks).not.toHaveBeenCalled()
  })

  it("reads a paid plan's offer of the pack, kept for this user alone", async () => {
    state.plan = "pro"

    const { result, queryClient } = renderOffer("subtitleMinutes")

    await waitFor(() =>
      expect(result.current).toEqual({
        id: "subtitleMinutes",
        buyable: false,
        blockedReason: "ultraRequired",
        balance: null,
      }),
    )
    expect(queryClient.getQueryData(["billing", "listCreditPacks", "user-1"])).toEqual(OFFERS)
  })

  it("doesn't ask when it isn't enabled, as in the popup", async () => {
    state.plan = "ultra"

    const { result } = renderOffer("aiCredit", false)

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(result.current).toBeUndefined()
    expect(state.listCreditPacks).not.toHaveBeenCalled()
  })
})
