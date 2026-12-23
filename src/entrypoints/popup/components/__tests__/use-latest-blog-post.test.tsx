// @vitest-environment jsdom
import type { ReactNode } from "react"
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { getLastViewedBlogDate, saveLastViewedBlogDate } from "@/utils/blog"
import { OPEN_WAIT_FOR_POST_MS, useLatestBlogPost } from "../use-latest-blog-post"

interface SessionState {
  data: { user: { id: string } } | null
  isPending: boolean
  error: Error | null
}

const { session, billingStatusMock, sendMessageMock, openInNewTabMock } = vi.hoisted(() => {
  const sessionRef: { current: SessionState } = {
    current: { data: null, isPending: false, error: null },
  }
  return {
    session: sessionRef,
    billingStatusMock: vi.fn<() => Promise<{ plan: string }>>(),
    sendMessageMock: vi.fn<(type: string, data: { url: string }) => Promise<unknown>>(),
    openInNewTabMock: vi.fn<(url: string) => Promise<void>>(async () => {}),
  }
})

vi.mock("jotai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("jotai")>()),
  useAtomValue: () => "zh-CN",
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: { useSession: () => session.current },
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

vi.mock("@/utils/message", () => ({
  sendMessage: (type: string, data: { url: string }) => sendMessageMock(type, data),
}))

vi.mock("@/utils/navigation", () => ({
  openInNewTab: (url: string) => openInNewTabMock(url),
}))

const SIGNED_IN: SessionState = { data: { user: { id: "u1" } }, isPending: false, error: null }

/** The website: answers each audience with a post of its own, dated the 20th. */
function serveBlog(dateFor: (audience: string | null) => string = () => "2026-11-20T00:00:00Z") {
  sendMessageMock.mockImplementation(async (_type, { url }) => {
    const audience = new URL(url).searchParams.get("audience")
    return {
      status: 200,
      body: JSON.stringify({
        date: dateFor(audience),
        title: `For ${audience ?? "everyone"}`,
        url: `/blog/for-${audience ?? "everyone"}`,
      }),
    }
  })
}

function requestedUrls() {
  return sendMessageMock.mock.calls.map(([, { url }]) => new URL(url))
}

function renderLatestBlogPost() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: 0,
        retry: false,
      },
    },
  })

  return renderHook(() => useLatestBlogPost(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  })
}

async function openedUrl(result: { current: ReturnType<typeof useLatestBlogPost> }) {
  openInNewTabMock.mockClear()
  await act(() => result.current.open())
  return openInNewTabMock.mock.calls[0]?.[0]
}

beforeEach(() => {
  fakeBrowser.reset()
  session.current = { data: null, isPending: false, error: null }
  serveBlog()
})

afterEach(() => {
  vi.clearAllMocks()
  billingStatusMock.mockReset()
  openInNewTabMock.mockReset()
  focusManager.setFocused(undefined)
})

describe("useLatestBlogPost", () => {
  it("asks for the post meant for a guest when nobody is signed in", async () => {
    const { result } = renderLatestBlogPost()

    await waitFor(() => expect(result.current.hasNewPost).toBe(true))
    const [url, ...rest] = requestedUrls()
    expect(rest).toEqual([])
    expect(url!.origin + url!.pathname).toBe("https://www.readfrog.app/api/blog/latest")
    expect(url!.searchParams.get("locale")).toBe("zh")
    expect(url!.searchParams.get("extensionVersion")).toMatch(/^\d+\.\d+\.\d+$/)
    expect(url!.searchParams.get("audience")).toBe("guest")
  })

  it.each(["free", "pro", "ultra"])("asks for the post meant for a %s account", async (plan) => {
    session.current = SIGNED_IN
    billingStatusMock.mockResolvedValue({ plan })

    const { result } = renderLatestBlogPost()

    await waitFor(() => expect(result.current.hasNewPost).toBe(true))
    expect(requestedUrls().map((url) => url.searchParams.get("audience"))).toEqual([plan])
    expect(await openedUrl(result)).toBe(`https://www.readfrog.app/blog/for-${plan}`)
  })

  it("asks only for posts meant for everyone when the billing lookup fails", async () => {
    session.current = SIGNED_IN
    billingStatusMock.mockRejectedValue(new Error("billing is down"))

    const { result } = renderLatestBlogPost()

    await waitFor(() => expect(result.current.hasNewPost).toBe(true))
    expect(requestedUrls()).toHaveLength(1)
    expect(requestedUrls()[0]!.searchParams.has("audience")).toBe(false)
  })

  it("asks only for posts meant for everyone when the session lookup fails", async () => {
    session.current = { data: null, isPending: false, error: new Error("offline") }

    const { result } = renderLatestBlogPost()

    await waitFor(() => expect(result.current.hasNewPost).toBe(true))
    expect(requestedUrls()).toHaveLength(1)
    expect(requestedUrls()[0]!.searchParams.has("audience")).toBe(false)
  })

  it("asks nothing while the session or billing loads, then asks once", async () => {
    let resolveBilling!: (value: { plan: string }) => void
    billingStatusMock.mockReturnValue(
      new Promise((resolve) => {
        resolveBilling = resolve
      }),
    )
    session.current = { data: null, isPending: true, error: null }

    const { result, rerender } = renderLatestBlogPost()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(sendMessageMock).not.toHaveBeenCalled()

    session.current = SIGNED_IN
    rerender()
    await waitFor(() => expect(billingStatusMock).toHaveBeenCalled())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(sendMessageMock).not.toHaveBeenCalled()

    await act(async () => {
      resolveBilling({ plan: "pro" })
    })

    await waitFor(() => expect(result.current.hasNewPost).toBe(true))
    expect(requestedUrls().map((url) => url.searchParams.get("audience"))).toEqual(["pro"])
  })

  it("asks again for the new plan's post once the plan changes", async () => {
    session.current = SIGNED_IN
    billingStatusMock.mockResolvedValue({ plan: "free" })
    serveBlog((audience) => (audience === "pro" ? "2026-11-25T00:00:00Z" : "2026-11-20T00:00:00Z"))

    const { result } = renderLatestBlogPost()
    await waitFor(() => expect(result.current.hasNewPost).toBe(true))
    expect(await openedUrl(result)).toBe("https://www.readfrog.app/blog/for-free")
    await waitFor(() => expect(result.current.hasNewPost).toBe(false))

    // Paid on the website, then came back to the browser.
    billingStatusMock.mockResolvedValue({ plan: "pro" })
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })

    await waitFor(() => expect(result.current.hasNewPost).toBe(true))
    expect(requestedUrls().at(-1)?.searchParams.get("audience")).toBe("pro")
    expect(await openedUrl(result)).toBe("https://www.readfrog.app/blog/for-pro")
  })

  it("keeps the post while a signed-out session is read again", async () => {
    const { result, rerender } = renderLatestBlogPost()
    await waitFor(() => expect(result.current.hasNewPost).toBe(true))

    // better-auth reads a signed-out session again as pending, as when the tab is shown again.
    session.current = { data: null, isPending: true, error: null }
    rerender()
    expect(result.current.hasNewPost).toBe(true)

    session.current = { data: null, isPending: false, error: null }
    rerender()
    expect(result.current.hasNewPost).toBe(true)
    expect(requestedUrls()).toHaveLength(1)
  })

  it("opens the reader's post when What's New is clicked before their plan arrives", async () => {
    let resolveBilling!: (value: { plan: string }) => void
    billingStatusMock.mockReturnValue(
      new Promise((resolve) => {
        resolveBilling = resolve
      }),
    )
    session.current = SIGNED_IN
    const { result } = renderLatestBlogPost()
    await waitFor(() => expect(billingStatusMock).toHaveBeenCalled())

    let opening!: Promise<void>
    act(() => {
      opening = result.current.open()
    })
    await act(async () => {
      resolveBilling({ plan: "pro" })
    })
    await act(() => opening)

    expect(openInNewTabMock).toHaveBeenCalledExactlyOnceWith(
      "https://www.readfrog.app/blog/for-pro",
    )
    expect(await getLastViewedBlogDate()).toEqual(new Date("2026-11-20T00:00:00Z"))
  })

  it("opens the blog's index when the plan does not arrive in time", async () => {
    billingStatusMock.mockReturnValue(new Promise(() => {}))
    session.current = SIGNED_IN
    const { result } = renderLatestBlogPost()
    await waitFor(() => expect(billingStatusMock).toHaveBeenCalled())

    vi.useFakeTimers()
    try {
      let opening!: Promise<void>
      act(() => {
        opening = result.current.open()
      })
      await act(() => vi.advanceTimersByTimeAsync(OPEN_WAIT_FOR_POST_MS))
      await act(() => opening)
    } finally {
      vi.useRealTimers()
    }

    expect(openInNewTabMock).toHaveBeenCalledExactlyOnceWith("https://www.readfrog.app/blog")
    expect(sendMessageMock).not.toHaveBeenCalled()
    expect(await getLastViewedBlogDate()).toBeNull()
  })

  it("never moves the last-viewed date back when the reader's newest post is an older one", async () => {
    // Saw a Pro post on the 20th; with billing down, the newest post for everyone is older.
    await saveLastViewedBlogDate(new Date("2026-11-20T00:00:00Z"))
    session.current = SIGNED_IN
    billingStatusMock.mockRejectedValue(new Error("billing is down"))
    serveBlog((audience) => (audience ? "2026-11-20T00:00:00Z" : "2026-11-10T00:00:00Z"))

    const { result } = renderLatestBlogPost()
    await waitFor(() => expect(requestedUrls()).toHaveLength(1))
    expect(result.current.hasNewPost).toBe(false)

    expect(await openedUrl(result)).toBe("https://www.readfrog.app/blog/for-everyone")
    expect(await getLastViewedBlogDate()).toEqual(new Date("2026-11-20T00:00:00Z"))
  })

  it("reports a post the user has not opened, and marks it read when opened", async () => {
    const date = new Date("2026-11-20T00:00:00Z")
    await saveLastViewedBlogDate(new Date("2026-11-01T00:00:00Z"))
    let lastViewedWhenTabOpened: Date | null = null
    openInNewTabMock.mockImplementation(async () => {
      lastViewedWhenTabOpened = await getLastViewedBlogDate()
    })

    const { result } = renderLatestBlogPost()
    await waitFor(() => expect(result.current.hasNewPost).toBe(true))

    await act(() => result.current.open())

    expect(openInNewTabMock).toHaveBeenCalledExactlyOnceWith(
      "https://www.readfrog.app/blog/for-guest",
    )
    // Marked read before the tab opens, which closes the popup.
    expect(lastViewedWhenTabOpened).toEqual(date)
    await waitFor(() => expect(result.current.hasNewPost).toBe(false))
  })
})
