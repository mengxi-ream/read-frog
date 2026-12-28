// @vitest-environment jsdom
import type { MangaUsage } from "@read-frog/api-contract"
import type { MangaAccess, MangaPrepareResult } from "@/utils/manga/protocol"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen } from "@testing-library/react"
import { atom } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { MangaUsageSection } from ".."

interface Account {
  access: MangaAccess
  usedPages: number
}

const state = vi.hoisted(() => ({
  userId: null as string | null,
  sessionPending: false,
  accounts: {} as Record<string, Account>,
  sessionListeners: new Set<() => void>(),
  sent: [] as [type: string, data?: unknown][],
}))

vi.mock("@/utils/atoms/config", () => ({
  configAtom: atom({ ...DEFAULT_CONFIG, betaExperience: { manga: true } }),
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

const usageOf = (usedPages: number): MangaUsage => ({
  plan: "pro",
  limitPages: 500,
  usedPages,
  remainingPages: 500 - usedPages,
  resetAt: "2027-01-01T00:00:00.000Z",
  rate: { burst: 4, refillMs: 5_000 },
})

// The background answers for whoever is logged in as it is asked.
vi.mock("@/utils/message", () => ({
  sendMessage: async (type: string, data?: unknown): Promise<MangaAccess | MangaPrepareResult> => {
    state.sent.push([type, data])
    const account = state.accounts[state.userId ?? ""]
    if (type === "getMangaAccess") return account?.access ?? "signedOut"
    return account ? { kind: "ok", usage: usageOf(account.usedPages) } : { kind: "signedOut" }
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
    state.accounts = {
      ada: { access: "allowed", usedPages: 12 },
      ben: { access: "allowed", usedPages: 340 },
      refused: { access: "denied", usedPages: 0 },
    }
  })

  // The page stays open while the reader logs in, or into another account, on the website.
  it("follows the account that is logged in", async () => {
    renderUsage()
    expect(await screen.findByText("options.usage.logInToView")).toBeInTheDocument()

    await logInAs("ada")
    expect(await screen.findByText(usedBy(12))).toBeInTheDocument()
    expect(screen.queryByText("options.usage.logInToView")).toBeNull()

    await logInAs("ben")
    expect(await screen.findByText(usedBy(340))).toBeInTheDocument()
    expect(screen.queryByText(usedBy(12))).toBeNull()

    await logInAs("refused")
    await vi.waitFor(() => expect(screen.queryByText("manga.usage.title")).toBeNull())

    await logInAs(null)
    expect(await screen.findByText("options.usage.logInToView")).toBeInTheDocument()
    expect(screen.queryByText(usedBy(340))).toBeNull()
  })

  it("asks nothing before it knows who is logged in", async () => {
    state.sessionPending = true
    renderUsage()
    await act(async () => {})
    expect(screen.queryByText("options.usage.logInToView")).toBeNull()

    await logInAs(null)
    expect(screen.getByText("options.usage.logInToView")).toBeInTheDocument()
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
