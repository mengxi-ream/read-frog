// @vitest-environment jsdom
import type { CreditPackOffer } from "@read-frog/api-contract"
import type { ReactNode } from "react"
import type { HostedAiStatusResult } from "@/components/llm-providers/use-hosted-ai-status"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { BuiltInAiUsage } from "@/components/usage/built-in-ai-usage"
import { DEPRECATED_STATUS_FIELDS } from "@/utils/hosted-ai/__tests__/test-models"
import { formatHostedAiResetAtLocal } from "@/utils/hosted-ai/status"

const { hostedAiState, creditPackOffer, openInNewTab } = vi.hoisted(() => {
  const state: { value: HostedAiStatusResult } = {
    value: { status: undefined, isSignedIn: true, isPending: true, isError: false },
  }
  return {
    hostedAiState: state,
    creditPackOffer: { value: undefined as CreditPackOffer | undefined },
    openInNewTab: vi.fn<(url: string) => Promise<void>>(),
  }
})

vi.mock("@/components/usage/credit-pack-offer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/usage/credit-pack-offer")>()),
  useCreditPackOffer: (_pack: string, { enabled = true }: { enabled?: boolean } = {}) =>
    enabled ? creditPackOffer.value : undefined,
}))

vi.mock("@/utils/navigation", () => ({ openInNewTab }))

vi.mock("@/components/llm-providers/use-hosted-ai-status", () => ({
  useHostedAiStatus: () => hostedAiState.value,
}))

// Inline the hover-only tooltip content so the feature list is assertable.
vi.mock("@/components/ui/base-ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}))

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, values?: Array<string | number>) =>
      values?.length ? `${key}:${values.join(",")}` : key,
  },
}))

describe("BuiltInAiUsage", () => {
  beforeEach(() => {
    hostedAiState.value = { status: undefined, isSignedIn: true, isPending: true, isError: false }
    creditPackOffer.value = undefined
    openInNewTab.mockReset()
  })

  it("renders one bar per credit pool whose fill is the remaining share", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [
          {
            periodKind: "weekly",
            usedPercent: 37.6,
            resetAt: "2026-08-16T03:36:00.000Z",
            features: ["pageTranslation", "customAction", "noteSuggestion"],
          },
        ],
        models: [],
        featureStatus: {},
      },
    }

    render(<BuiltInAiUsage />)

    // The track is the full quota; the indicator holds what is left (100 - 37.6 → 62).
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "62")
    expect(screen.getByText("options.apiProviders.builtInAiUsage.remaining:62")).toBeInTheDocument()
    // The label counts features; the names live in the hover list.
    expect(
      screen.getByText("options.apiProviders.builtInAiUsage.supportedFeatures:3"),
    ).toBeInTheDocument()
    expect(
      screen.getByText("options.apiProviders.builtInAiUsage.features.pageTranslation"),
    ).toBeInTheDocument()
    expect(
      screen.getByText("options.apiProviders.builtInAiUsage.features.customAction"),
    ).toBeInTheDocument()
    expect(
      screen.getByText("options.apiProviders.builtInAiUsage.features.noteSuggestion"),
    ).toBeInTheDocument()
    expect(screen.getByText("options.apiProviders.builtInAiUsage.weekly")).toBeInTheDocument()
    // Rendered in the viewer's own timezone, not UTC.
    const expectedLocalResetAt = formatHostedAiResetAtLocal("2026-08-16T03:36:00.000Z")
    expect(
      screen.getByText(`options.apiProviders.builtInAiUsage.resetsAt:${expectedLocalResetAt}`),
    ).toBeInTheDocument()
  })

  it("clamps an overspent pool to an empty bar instead of a negative one", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [
          {
            periodKind: "daily",
            usedPercent: 120,
            resetAt: null,
            features: ["customAction"],
          },
        ],
        models: [],
        featureStatus: {},
      },
    }

    render(<BuiltInAiUsage />)

    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0")
    expect(screen.getByText("options.apiProviders.builtInAiUsage.remaining:0")).toBeInTheDocument()
  })

  it("falls back to the unavailability line when the status request fails", () => {
    hostedAiState.value = { status: undefined, isSignedIn: true, isPending: false, isError: true }

    render(<BuiltInAiUsage />)

    expect(screen.getByText("hostedAi.availability.serviceUnavailable")).toBeInTheDocument()
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument()
  })

  it("shows the shared pool-row skeleton while the status is loading", () => {
    render(<BuiltInAiUsage />)

    // UsagePoolRowSkeleton: name and amount, bar, meta and date — the same as AI subtitles.
    expect(document.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(5)
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument()
  })

  it("asks guests to log in instead of showing their trial pool", () => {
    hostedAiState.value = {
      isSignedIn: false,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [
          { periodKind: "daily", usedPercent: 0, resetAt: null, features: ["customAction"] },
        ],
        models: [],
        featureStatus: {},
      },
    }

    render(<BuiltInAiUsage />)

    expect(screen.getByText("options.usage.logInToView")).toBeInTheDocument()
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument()
  })

  it("treats an empty pool list like an unavailable status", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: { ...DEPRECATED_STATUS_FIELDS, creditPools: [], models: [], featureStatus: {} },
    }

    render(<BuiltInAiUsage />)

    expect(screen.getByText("hostedAi.availability.serviceUnavailable")).toBeInTheDocument()
  })

  it("renders one bar per pool when several pools fund different features", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [
          { periodKind: "daily", usedPercent: 10, resetAt: null, features: ["customAction"] },
          { periodKind: "weekly", usedPercent: 5, resetAt: null, features: ["pageTranslation"] },
        ],
        models: [],
        featureStatus: {},
      },
    }

    render(<BuiltInAiUsage />)

    const bars = screen.getAllByRole("progressbar")
    expect(bars).toHaveLength(2)
    expect(bars[0]).toHaveAttribute("aria-valuenow", "90")
    expect(bars[1]).toHaveAttribute("aria-valuenow", "95")
  })

  it("names PDF translation in a pool's feature list", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [
          {
            periodKind: "weekly",
            usedPercent: 0,
            resetAt: null,
            features: ["pageTranslation", "pdfTranslation"],
          },
        ],
        models: [],
        featureStatus: {},
      },
    }

    render(<BuiltInAiUsage />)

    expect(
      screen.getByText("options.apiProviders.builtInAiUsage.features.pdfTranslation"),
    ).toBeInTheDocument()
  })

  // The server names the features a pool pays for as strings, so that one it
  // adds later needs no release of the extension to keep working.
  it("leaves out a feature this build does not know, and a pool that pays for nothing else", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [
          {
            periodKind: "weekly",
            usedPercent: 20,
            resetAt: null,
            features: ["chat", "aFeatureOfNextYear"],
          },
          { periodKind: "daily", usedPercent: 0, resetAt: null, features: ["aFeatureOfNextYear"] },
        ],
        models: [],
        featureStatus: {},
      },
    }

    render(<BuiltInAiUsage />)

    const bars = screen.getAllByRole("progressbar")
    expect(bars).toHaveLength(1)
    expect(bars[0]).toHaveAttribute("aria-valuenow", "80")
    expect(
      screen.getByText("options.apiProviders.builtInAiUsage.supportedFeatures:1"),
    ).toBeInTheDocument()
    expect(
      screen.getByText("options.apiProviders.builtInAiUsage.features.chat"),
    ).toBeInTheDocument()
    expect(screen.queryByText(/aFeatureOfNextYear/)).not.toBeInTheDocument()
  })

  it("lists a one-time pool after the recurring ones, with its expiry instead of a reset", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [
          { periodKind: "daily", usedPercent: 40, resetAt: null, features: ["customAction"] },
          {
            periodKind: "once",
            usedPercent: 12.5,
            expiresAt: "2026-11-25T00:00:00.000Z",
            features: ["pageTranslation", "customAction", "videoSubtitles"],
          },
        ],
        models: [],
        featureStatus: {},
      },
    }

    render(<BuiltInAiUsage />)

    const bars = screen.getAllByRole("progressbar")
    expect(bars).toHaveLength(2)
    expect(bars[0]).toHaveAttribute("aria-valuenow", "60")
    // 100 - 12.5 rounds to 88.
    expect(bars[1]).toHaveAttribute("aria-valuenow", "88")
    expect(screen.getByText("options.apiProviders.builtInAiUsage.oneTime")).toBeInTheDocument()
    expect(
      screen.getByText("options.apiProviders.builtInAiUsage.supportedFeatures:3"),
    ).toBeInTheDocument()
    const expectedLocalExpiresAt = formatHostedAiResetAtLocal("2026-11-25T00:00:00.000Z")
    expect(
      screen.getByText(`options.apiProviders.builtInAiUsage.expiresAt:${expectedLocalExpiresAt}`),
    ).toBeInTheDocument()
    expect(screen.queryByText(/builtInAiUsage\.resetsAt/)).not.toBeInTheDocument()
  })

  it("shows a one-time pool even when no recurring pool is reported", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [
          {
            periodKind: "once",
            usedPercent: 100,
            expiresAt: "2026-11-25T00:00:00.000Z",
            features: ["customAction"],
          },
        ],
        models: [],
        featureStatus: {},
      },
    }

    render(<BuiltInAiUsage />)

    // A spent one-time pool is still listed until it expires.
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0")
    expect(screen.queryByText("hostedAi.availability.serviceUnavailable")).not.toBeInTheDocument()
  })

  it("leaves out the expiry when the server sends an unreadable one", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [
          {
            periodKind: "once",
            usedPercent: 0,
            expiresAt: "not-a-date",
            features: ["customAction"],
          },
        ],
        models: [],
        featureStatus: {},
      },
    }

    render(<BuiltInAiUsage />)

    expect(screen.getByText("options.apiProviders.builtInAiUsage.oneTime")).toBeInTheDocument()
    expect(screen.queryByText(/builtInAiUsage\.expiresAt/)).not.toBeInTheDocument()
  })

  it("names the credit packs' pool apart from credit the account was given", () => {
    hostedAiState.value = {
      isSignedIn: true,
      isPending: false,
      isError: false,
      status: {
        ...DEPRECATED_STATUS_FIELDS,
        creditPools: [
          { periodKind: "weekly", usedPercent: 100, resetAt: null, features: ["customAction"] },
          {
            periodKind: "once",
            usedPercent: 27,
            expiresAt: "2027-01-31T00:00:00.000Z",
            features: ["customAction"],
            source: "grant",
          },
          {
            periodKind: "once",
            usedPercent: 27,
            expiresAt: "2027-12-16T00:00:00.000Z",
            features: ["customAction"],
            source: "creditPack",
          },
        ],
        models: [],
        featureStatus: {},
      },
    }

    render(<BuiltInAiUsage />)

    expect(screen.getAllByRole("progressbar")).toHaveLength(3)
    expect(screen.getByText("options.apiProviders.builtInAiUsage.oneTime")).toBeInTheDocument()
    expect(screen.getByText("options.apiProviders.builtInAiUsage.creditPack")).toBeInTheDocument()
    const expectedLocalExpiresAt = formatHostedAiResetAtLocal("2027-12-16T00:00:00.000Z")
    expect(
      screen.getByText(`options.apiProviders.builtInAiUsage.expiresAt:${expectedLocalExpiresAt}`),
    ).toBeInTheDocument()
  })

  it("offers the AI credit pack beside the title when the account may buy one", () => {
    creditPackOffer.value = { id: "aiCredit", buyable: true, blockedReason: null, balance: null }

    render(<BuiltInAiUsage />)
    fireEvent.click(screen.getByRole("button", { name: "action.buyAiCreditPack" }))

    expect(openInNewTab).toHaveBeenCalledWith(
      "https://www.readfrog.app/billing/credit-packs?pack=aiCredit&entry=extension_upgrade",
    )
  })

  it("leaves the pack out where the link is turned off, as in the popup", () => {
    creditPackOffer.value = { id: "aiCredit", buyable: true, blockedReason: null, balance: null }

    render(<BuiltInAiUsage showBuyLink={false} />)

    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it.each([
    [
      "the account may not buy one now",
      { id: "aiCredit", buyable: false, blockedReason: "trialing", balance: null },
    ],
    ["the offer isn't known", undefined],
  ] as const)("offers no pack when %s", (_, offer) => {
    creditPackOffer.value = offer

    render(<BuiltInAiUsage />)

    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })
})
