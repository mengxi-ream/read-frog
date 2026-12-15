// @vitest-environment jsdom
import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import { createElement } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  getQueriesStatus,
  getReviewTimezone,
  getSessionStatus,
  useReviewSession,
} from "../use-review-due-count"

const auth = vi.hoisted(() => ({
  session: {} as {
    data: { user: { id: string; timezone?: unknown } } | null
    isPending: boolean
    error: { status: number } | null
    refetch: () => Promise<void>
  },
  fetch: vi.fn<(path: string, options: unknown) => Promise<{ data: unknown; error: unknown }>>(),
  refetch: vi.fn<() => Promise<void>>(),
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => auth.session,
    $fetch: (path: string, options: unknown) => auth.fetch(path, options),
  },
  uncachedAuthFetch: "uncached-fetch",
}))
vi.mock("@/utils/orpc/client", () => ({ orpc: {} }))

describe("getQueriesStatus", () => {
  it("is ready once every query has data, and loading before", () => {
    expect(
      getQueriesStatus([
        { data: [], isError: false },
        { data: {}, isError: false },
      ]),
    ).toBe("ready")
    expect(
      getQueriesStatus([
        { data: [], isError: false },
        { data: undefined, isError: false },
      ]),
    ).toBe("loading")
  })

  it("is an error when a query fails with nothing to show", () => {
    expect(
      getQueriesStatus([
        { data: [], isError: false },
        { data: undefined, isError: true },
      ]),
    ).toBe("error")
  })

  it("stays ready when a refetch fails, so the numbers on screen stay", () => {
    expect(
      getQueriesStatus([
        { data: [], isError: true },
        { data: {}, isError: false },
      ]),
    ).toBe("ready")
  })
})

describe("getReviewTimezone", () => {
  it("counts the days in the account's time zone, as the website does", () => {
    expect(getReviewTimezone("Asia/Shanghai", "Europe/Paris")).toBe("Asia/Shanghai")
  })

  it("falls back to this browser's zone without a usable account zone", () => {
    for (const accountZone of [undefined, null, "", "Mars/Olympus_Mons"]) {
      expect(getReviewTimezone(accountZone, "Europe/Paris")).toBe("Europe/Paris")
    }
  })

  it("falls back to UTC, as the website does, when the browser's zone is no zone either", () => {
    // A browser with no zone set up reports "Etc/Unknown" or none; Chrome's Intl takes "Factory"
    // but Temporal doesn't. getStudyDate would throw on any of them during render.
    for (const browserZone of ["Etc/Unknown", undefined, "", "Factory"]) {
      expect(getReviewTimezone(undefined, browserZone)).toBe("UTC")
    }
  })
})

describe("getSessionStatus", () => {
  it("is ready with a user, and loading until the session answers", () => {
    expect(getSessionStatus({ hasUser: true, isPending: false, error: null })).toBe("ready")
    expect(getSessionStatus({ hasUser: false, isPending: true, error: null })).toBe("loading")
  })

  it("is a guest only when signed out, not when the session request fails", () => {
    expect(getSessionStatus({ hasUser: false, isPending: false, error: null })).toBe("guest")
    expect(getSessionStatus({ hasUser: false, isPending: false, error: { status: 401 } })).toBe(
      "guest",
    )
    expect(getSessionStatus({ hasUser: false, isPending: false, error: { status: 503 } })).toBe(
      "error",
    )
  })

  it("stays ready when a session refresh fails and keeps the user", () => {
    expect(getSessionStatus({ hasUser: true, isPending: false, error: { status: 503 } })).toBe(
      "ready",
    )
  })
})

describe("useReviewSession", () => {
  beforeEach(() => {
    auth.fetch.mockReset()
    auth.refetch.mockReset()
    auth.session = {
      data: { user: { id: "u1", timezone: "Asia/Shanghai" } },
      isPending: false,
      error: null,
      refetch: auth.refetch,
    }
  })

  function renderSession(freshTimezone: boolean) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children)
    return renderHook(() => useReviewSession({ freshTimezone }), { wrapper })
  }

  it("reads the account's zone again past the auth cache, which keeps an old one for a day", async () => {
    auth.fetch.mockResolvedValue({
      data: { user: { id: "u1", timezone: "America/New_York" } },
      error: null,
    })
    const { result } = renderSession(true)

    expect(result.current.timezone).toBe("Asia/Shanghai")
    await waitFor(() => expect(result.current.timezone).toBe("America/New_York"))
    expect(auth.fetch).toHaveBeenCalledWith("/get-session", {
      method: "GET",
      customFetchImpl: "uncached-fetch",
    })
  })

  it("keeps the cached session's zone when the uncached read fails", async () => {
    auth.fetch.mockResolvedValue({ data: null, error: { status: 503, statusText: "Unavailable" } })
    const { result } = renderSession(true)

    await waitFor(() => expect(auth.fetch).toHaveBeenCalled())
    expect(result.current.timezone).toBe("Asia/Shanghai")
  })

  it("makes no request of its own without freshTimezone", () => {
    const { result } = renderSession(false)

    expect(result.current.timezone).toBe("Asia/Shanghai")
    expect(auth.fetch).not.toHaveBeenCalled()
  })

  it("reports a failed session request as an error, and retries the session", () => {
    auth.session = { data: null, isPending: false, error: { status: 503 }, refetch: auth.refetch }
    const { result } = renderSession(true)

    expect(result.current.status).toBe("error")
    expect(auth.fetch).not.toHaveBeenCalled()
    result.current.refetch()
    expect(auth.refetch).toHaveBeenCalledTimes(1)
  })
})
