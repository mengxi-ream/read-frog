// @vitest-environment jsdom
import type { MangaPrepareResult } from "@/utils/manga/protocol"
import type { MangaUsage, MangaUsagePool } from "@/utils/manga/usage-schema"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { MangaUsageSection } from ".."

interface Account {
  allowed: boolean
  usedPages: number
  /** Let in as it was asked about, and refused a moment later. */
  refusedSince?: boolean
  /** Not sent by a server that predates pools. */
  pools?: MangaUsagePool[]
}

const state = vi.hoisted(() => ({
  userId: null as string | null,
  sessionPending: false,
  accounts: {} as Record<string, Account>,
  /** What the server last said in this browser, as the background keeps it. */
  allowedLast: false,
  sessionListeners: new Set<() => void>(),
  sent: [] as [type: string, data?: unknown][],
}))

vi.mock("@/utils/auth/auth-client", async () => {
  const { useSyncExternalStore } = await import("react")
  const subscribe = (listener: () => void) => {
    state.sessionListeners.add(listener)
    return () => state.sessionListeners.delete(listener)
  }
  return {
    authClient: {
      useSession: () => {
        const userId = useSyncExternalStore(subscribe, () => state.userId)
        const isPending = useSyncExternalStore(subscribe, () => state.sessionPending)
        return { data: userId ? { user: { id: userId } } : null, isPending }
      },
    },
  }
})

const usageOf = ({ usedPages, pools }: Account): MangaUsage => ({
  plan: "pro",
  limitPages: 500,
  usedPages,
  remainingPages: 500 - usedPages,
  resetAt: "2027-01-01T00:00:00.000Z",
  rate: { burst: 4, refillMs: 5_000 },
  pools,
})

// The background answers for whoever is logged in as it is asked.
vi.mock("@/utils/message", () => ({
  sendMessage: async (type: string, data?: unknown): Promise<boolean | MangaPrepareResult> => {
    state.sent.push([type, data])
    const account = state.accounts[state.userId ?? ""]
    if (type === "getMangaAccess")
      return (state.allowedLast = account?.allowed ?? state.allowedLast)
    if (account?.refusedSince) return { kind: "restricted" }
    return account ? { kind: "ok", usage: usageOf(account) } : { kind: "signedOut" }
  },
}))

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, values?: (string | number)[]) =>
      values?.length ? `${key}:${values.join(",")}` : key,
  },
}))

async function logInAs(userId: string | null) {
  await act(async () => {
    state.userId = userId
    state.sessionPending = false
    for (const listener of state.sessionListeners) listener()
  })
}

function renderUsage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MangaUsageSection />
    </QueryClientProvider>,
  )
}

const usedBy = (pages: number) => `manga.usage.used:${pages}`

describe("manga usage", () => {
  beforeEach(() => {
    state.userId = null
    state.sessionPending = false
    state.sent = []
    state.allowedLast = false
    state.accounts = {
      ada: { allowed: true, usedPages: 12 },
      ben: { allowed: true, usedPages: 340 },
      refused: { allowed: false, usedPages: 0 },
      refusedSince: { allowed: true, usedPages: 0, refusedSince: true },
    }
  })

  // The page stays open while the reader logs in, or into another account, on the website.
  it("follows the account that is logged in", async () => {
    state.userId = "ada"
    renderUsage()
    expect(await screen.findByText(usedBy(12))).toBeInTheDocument()

    await logInAs("ben")
    expect(await screen.findByText(usedBy(340))).toBeInTheDocument()
    expect(screen.queryByText(usedBy(12))).toBeNull()

    await logInAs(null)
    expect(await screen.findByText("options.usage.logInToView")).toBeInTheDocument()
    expect(screen.queryByText(usedBy(340))).toBeNull()

    await logInAs("refused")
    await vi.waitFor(() => expect(screen.queryByText("manga.usage.title")).toBeNull())
  })

  // Production, until the server that sends pools is deployed.
  it("shows the plan's row alone for a server that sends no pools", async () => {
    state.userId = "ada"
    renderUsage()
    expect(await screen.findByText("manga.usage.pools.monthly")).toBeInTheDocument()
    expect(screen.getAllByRole("progressbar")).toHaveLength(1)
    expect(screen.getByText("manga.usage.remainingOf:488,500")).toBeInTheDocument()
    expect(screen.getByText(/^manga\.usage\.resetsOn:/)).toBeInTheDocument()
  })

  it("shows each pool with its own counts and date, one of an unknown source as given", async () => {
    const pool = { limitPages: 500, resetAt: null, expiresAt: null }
    const expiresAt = "2027-01-30T00:00:00.000Z"
    state.accounts.ada!.pools = [
      { ...pool, id: "a", source: "grant", usedPages: 9, remainingPages: 491, expiresAt },
      { ...pool, id: "b", source: "later", usedPages: 0, remainingPages: 500, expiresAt },
      {
        ...pool,
        id: "c",
        source: "plan",
        usedPages: 3,
        remainingPages: 497,
        resetAt: "2027-01-01T00:00:00.000Z",
      },
    ]
    state.userId = "ada"
    renderUsage()
    await screen.findByText("manga.usage.pools.monthly")
    const texts = (pattern: RegExp) =>
      screen.getAllByText(pattern).map((element) => element.textContent?.split(":")[0])
    expect(texts(/^manga\.usage\.pools\./)).toEqual([
      "manga.usage.pools.grant",
      "manga.usage.pools.grant",
      "manga.usage.pools.monthly",
    ])
    expect(texts(/^manga\.usage\.(resets|expires)On:/)).toEqual([
      "manga.usage.expiresOn",
      "manga.usage.expiresOn",
      "manga.usage.resetsOn",
    ])
    expect(screen.getAllByText(/^manga\.usage\.used:/).map((used) => used.textContent)).toEqual(
      [9, 0, 3].map(usedBy),
    )
  })

  it.each([
    ["who is logged out", null],
    ["the server doesn't let in", "refused"],
  ])("says nothing of manga to a reader %s", async (_, userId) => {
    state.userId = userId
    const { container } = renderUsage()
    await vi.waitFor(() => expect(state.sent).toEqual([["getMangaAccess", { fresh: true }]]))
    await act(async () => {})
    expect(container).toBeEmptyDOMElement()
  })

  it("goes when the server refuses the account after all", async () => {
    state.userId = "refusedSince"
    const { container } = renderUsage()
    await vi.waitFor(() => expect(state.sent).toHaveLength(2))
    await act(async () => {})
    expect(container).toBeEmptyDOMElement()
  })

  it("doesn't ask for the allowance of a reader who logged out", async () => {
    state.allowedLast = true
    renderUsage()
    expect(await screen.findByText("options.usage.logInToView")).toBeInTheDocument()
    expect(state.sent).toEqual([["getMangaAccess", { fresh: true }]])
  })

  it("asks nothing before it knows who is logged in", async () => {
    state.sessionPending = true
    renderUsage()
    await act(async () => {})
    expect(state.sent).toEqual([])
  })

  // The background keeps a refusal a while, and this page is where someone let in since looks.
  it("asks the server itself whether the account may use manga", async () => {
    state.userId = "ada"
    renderUsage()
    expect(await screen.findByText(usedBy(12))).toBeInTheDocument()
    expect(state.sent).toEqual([
      ["getMangaAccess", { fresh: true }],
      ["fetchMangaUsage", undefined],
    ])
  })
})
