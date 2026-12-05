// @vitest-environment jsdom
import type { ReactNode } from "react"
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const { billingStatusMock } = vi.hoisted(() => ({
  billingStatusMock: vi.fn<() => Promise<{ plan: string }>>(),
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: "u1" } }, isPending: false }),
  },
}))

vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    billing: {
      status: {
        queryKey: () => ["billing", "status"],
        queryOptions: (options: object) => ({ ...options, queryFn: () => billingStatusMock() }),
      },
    },
  },
}))

const { useResolvedAccountPlan } = await import("../shared")

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
}

afterEach(() => {
  billingStatusMock.mockReset()
  focusManager.setFocused(undefined)
})

describe("useResolvedAccountPlan", () => {
  it("picks up an upgrade made elsewhere once the page is back in view", async () => {
    billingStatusMock.mockResolvedValue({ plan: "free" })
    const { result } = renderHook(() => useResolvedAccountPlan(), { wrapper })
    await waitFor(() => expect(result.current).toBe("free"))

    // Paid on the website in another tab, well inside the five-minute staleTime.
    billingStatusMock.mockResolvedValue({ plan: "pro" })
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })

    await waitFor(() => expect(result.current).toBe("pro"))
    expect(billingStatusMock).toHaveBeenCalledTimes(2)
  })
})
