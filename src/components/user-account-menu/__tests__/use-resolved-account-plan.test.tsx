// @vitest-environment jsdom
import type { ReactNode } from "react"
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

interface SessionState {
  data: { user: { id: string } } | null
  isPending: boolean
  error: Error | null
}

const SIGNED_IN: SessionState = { data: { user: { id: "u1" } }, isPending: false, error: null }

const { billingStatusMock, session } = vi.hoisted(() => {
  const sessionRef: { current: SessionState } = {
    current: { data: null, isPending: false, error: null },
  }
  return { billingStatusMock: vi.fn<() => Promise<{ plan: string }>>(), session: sessionRef }
})

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => session.current,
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

const { useAccountAudience, useResolvedAccountPlan } = await import("../shared")

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
}

beforeEach(() => {
  session.current = SIGNED_IN
})

afterEach(() => {
  billingStatusMock.mockReset()
  focusManager.setFocused(undefined)
})

function renderBoth() {
  return renderHook(() => ({ audience: useAccountAudience(), plan: useResolvedAccountPlan() }), {
    wrapper,
  })
}

describe("useAccountAudience", () => {
  it("is still loading, for both, while the session loads", () => {
    session.current = { data: null, isPending: true, error: null }
    const { result } = renderBoth()

    expect(result.current).toEqual({ audience: undefined, plan: undefined })
  })

  it("is still loading, for both, while billing loads", () => {
    billingStatusMock.mockReturnValue(new Promise(() => {}))
    const { result } = renderBoth()

    expect(result.current).toEqual({ audience: undefined, plan: undefined })
  })

  it("is the plan, for both, once billing answers", async () => {
    billingStatusMock.mockResolvedValue({ plan: "ultra" })
    const { result } = renderBoth()

    await waitFor(() => expect(result.current).toEqual({ audience: "ultra", plan: "ultra" }))
  })

  it("tells a guest from a failed lookup, which the plan alone does not", async () => {
    session.current = { data: null, isPending: false, error: null }
    const guest = renderBoth()
    expect(guest.result.current).toEqual({ audience: "guest", plan: null })

    session.current = SIGNED_IN
    billingStatusMock.mockRejectedValue(new Error("billing is down"))
    const failedBilling = renderBoth()
    await waitFor(() =>
      expect(failedBilling.result.current).toEqual({ audience: null, plan: null }),
    )

    session.current = { data: null, isPending: false, error: new Error("offline") }
    const failedSession = renderBoth()
    expect(failedSession.result.current).toEqual({ audience: null, plan: null })
  })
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
