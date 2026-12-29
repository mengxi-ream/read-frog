// @vitest-environment jsdom
import type { CreditPackOffer, VideoTranscriptUsage } from "@read-frog/api-contract"
import { ORPCError } from "@orpc/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AiSubtitlesUsage } from "@/components/usage/ai-subtitles-usage"

const state = vi.hoisted(() => ({
  signedIn: true,
  sessionListeners: new Set<() => void>(),
  getUsage: vi.fn<() => Promise<VideoTranscriptUsage>>(),
  refetchSession: vi.fn<() => Promise<void>>(),
  sendMessage: vi.fn<(type: string) => Promise<void>>(),
  creditPackOffer: undefined as CreditPackOffer | undefined,
  openInNewTab: vi.fn<(url: string) => Promise<void>>(),
}))

vi.mock("@/components/usage/credit-pack-offer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/usage/credit-pack-offer")>()),
  useCreditPackOffer: (_pack: string, { enabled = true }: { enabled?: boolean } = {}) =>
    enabled ? state.creditPackOffer : undefined,
}))

vi.mock("@/utils/navigation", () => ({ openInNewTab: state.openInNewTab }))

/** Changes the session the way better-auth's store does: every reader re-renders. */
function setSignedIn(signedIn: boolean) {
  state.signedIn = signedIn
  for (const listener of state.sessionListeners) listener()
}

vi.mock("@/utils/auth/auth-client", async () => {
  const { useSyncExternalStore } = await import("react")
  return {
    authClient: {
      useSession: () => {
        const signedIn = useSyncExternalStore(
          (listener) => {
            state.sessionListeners.add(listener)
            return () => state.sessionListeners.delete(listener)
          },
          () => state.signedIn,
        )
        return {
          data: signedIn ? { user: { id: "user-1" } } : null,
          isPending: false,
          refetch: state.refetchSession,
        }
      },
    },
  }
})

vi.mock("@/utils/message", () => ({
  sendMessage: (type: string) => state.sendMessage(type),
}))

vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    videoTranscript: {
      getUsage: {
        queryOptions: (options: Record<string, unknown>) => ({
          queryKey: ["videoTranscript", "getUsage"],
          queryFn: () => state.getUsage(),
          ...options,
        }),
      },
    },
  },
}))

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, values?: Array<string | number>) =>
      values?.length ? `${key}:${values.join(",")}` : key,
  },
}))

function renderUsage(usage = <AiSubtitlesUsage />) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}>{usage}</QueryClientProvider>)
}

const PAID_USAGE: VideoTranscriptUsage = {
  plan: "pro",
  usedMinutes: 25,
  limitMinutes: 1300,
  remainingMinutes: 1275,
  pools: [
    {
      id: "subscription",
      usedMinutes: 25,
      limitMinutes: 1000,
      remainingMinutes: 975,
      resetAt: "2026-12-01T00:00:00.000Z",
      expiresAt: null,
    },
    {
      id: "launchBonus",
      usedMinutes: 0,
      limitMinutes: 300,
      remainingMinutes: 300,
      resetAt: null,
      expiresAt: "2027-08-13T00:00:00.000Z",
    },
  ],
}

describe("AiSubtitlesUsage", () => {
  beforeEach(() => {
    state.signedIn = true
    state.getUsage.mockReset()
    state.refetchSession.mockReset().mockResolvedValue(undefined)
    state.sendMessage.mockReset().mockResolvedValue(undefined)
    state.creditPackOffer = undefined
    state.openInNewTab.mockReset()
  })

  it("asks a guest to log in without requesting usage", () => {
    state.signedIn = false

    renderUsage()

    expect(screen.getByText("options.usage.logInToView")).toBeInTheDocument()
    expect(state.getUsage).not.toHaveBeenCalled()
  })

  it("says the quota could not load, without requesting it, when the sign-in check failed", () => {
    state.signedIn = false

    renderUsage(<AiSubtitlesUsage sessionCheckFailed />)

    expect(screen.getByText("options.videoSubtitles.aiQuota.loadError")).toBeInTheDocument()
    expect(screen.queryByText("options.usage.logInToView")).not.toBeInTheDocument()
    expect(state.getUsage).not.toHaveBeenCalled()
  })

  it("says a free account needs a subscription", async () => {
    state.getUsage.mockResolvedValue({ ...PAID_USAGE, plan: "free", pools: [] })

    renderUsage()

    expect(
      await screen.findByText("options.videoSubtitles.aiQuota.upgradeRequired"),
    ).toBeInTheDocument()
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument()
  })

  it("reads the beta 403 as needing a subscription", async () => {
    state.getUsage.mockRejectedValue(new ORPCError("FORBIDDEN"))

    renderUsage()

    expect(
      await screen.findByText("options.videoSubtitles.aiQuota.upgradeRequired"),
    ).toBeInTheDocument()
  })

  it("rechecks a session the server has ended, so the card turns logged out", async () => {
    state.getUsage.mockRejectedValue(new ORPCError("UNAUTHORIZED"))
    const order: string[] = []
    state.sendMessage.mockImplementation(async (type) => {
      order.push(type)
    })
    state.refetchSession.mockImplementation(async () => {
      order.push("refetchSession")
      setSignedIn(false)
    })

    renderUsage()

    expect(await screen.findByText("options.usage.logInToView")).toBeInTheDocument()
    await waitFor(() => expect(state.signedIn).toBe(false))
    // The cache goes first, or the refetch would read the stale session back.
    expect(order).toEqual(["invalidateAuthCache", "refetchSession"])
    expect(state.getUsage).toHaveBeenCalledTimes(1)
  })

  it("rechecks only once when the server still reports the session", async () => {
    state.getUsage.mockRejectedValue(new ORPCError("UNAUTHORIZED"))
    // Reloading, the session reads as signed out for a moment, then signed in again.
    state.refetchSession.mockImplementation(async () => {
      setSignedIn(false)
      await new Promise((resolve) => setTimeout(resolve, 10))
      setSignedIn(true)
    })

    renderUsage()

    await waitFor(() => expect(state.refetchSession).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(state.getUsage).toHaveBeenCalledTimes(2))
    expect(await screen.findByText("options.usage.logInToView")).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(state.sendMessage).toHaveBeenCalledTimes(1)
    expect(state.refetchSession).toHaveBeenCalledTimes(1)
  })

  it("does not recheck the session for any other failure", async () => {
    state.getUsage.mockRejectedValue(new ORPCError("FORBIDDEN"))

    renderUsage()

    expect(
      await screen.findByText("options.videoSubtitles.aiQuota.upgradeRequired"),
    ).toBeInTheDocument()
    expect(state.sendMessage).not.toHaveBeenCalled()
    expect(state.refetchSession).not.toHaveBeenCalled()
  })

  it("says the quota could not load on any other failure", async () => {
    state.getUsage.mockRejectedValue(new Error("network down"))

    renderUsage()

    expect(await screen.findByText("options.videoSubtitles.aiQuota.loadError")).toBeInTheDocument()
  })

  it("offers Ultra the minute pack beside the title when it may buy one", () => {
    state.getUsage.mockResolvedValue(PAID_USAGE)
    state.creditPackOffer = {
      id: "subtitleMinutes",
      buyable: true,
      blockedReason: null,
      balance: null,
    }

    renderUsage()
    fireEvent.click(screen.getByRole("button", { name: "action.buySubtitleMinutePack" }))

    expect(state.openInNewTab).toHaveBeenCalledWith(
      "https://www.readfrog.app/billing/credit-packs?pack=subtitleMinutes&entry=extension_upgrade&feature=video_subtitles",
    )
  })

  it("offers Pro nothing there: only Ultra may buy minutes", async () => {
    state.getUsage.mockResolvedValue(PAID_USAGE)
    state.creditPackOffer = {
      id: "subtitleMinutes",
      buyable: false,
      blockedReason: "ultraRequired",
      balance: null,
    }

    renderUsage()

    await screen.findAllByRole("progressbar")
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it("offers nothing there when Ultra may not buy minutes now, as on a trial", () => {
    state.getUsage.mockResolvedValue(PAID_USAGE)
    state.creditPackOffer = {
      id: "subtitleMinutes",
      buyable: false,
      blockedReason: "trialing",
      balance: null,
    }

    renderUsage()

    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })
})
