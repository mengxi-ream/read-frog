// @vitest-environment jsdom
import type { SignedInBrowser } from "@/utils/auth/signed-in-browsers"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render as renderDom, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { UsageCard } from "@/entrypoints/options/pages/usage/usage-card"

const ACCOUNT_STATE = { LOADING: "loading", GUEST: "guest", AUTHED: "authed" } as const

const account = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}))

const features = vi.hoisted(() => ({ subtitlesOn: true }))

vi.mock("@/hooks/use-feature-on", () => ({
  useFeatureOn: (id: string) => (id === "videoSubtitles" ? features.subtitlesOn : true),
}))

vi.mock("@/components/user-account-menu/shared", () => ({
  ACCOUNT_STATE: { LOADING: "loading", GUEST: "guest", AUTHED: "authed" },
  AccountAvatar: () => <span data-testid="avatar" />,
  useUserAccountMenu: () => account.value,
}))

vi.mock("@/entrypoints/options/pages/usage/built-in-ai-usage", () => ({
  BuiltInAiUsage: () => <div data-testid="built-in-ai-usage" />,
}))

vi.mock("@/entrypoints/options/pages/usage/ai-subtitles-usage", () => ({
  AiSubtitlesUsage: () => <div data-testid="ai-subtitles-usage" />,
}))

vi.mock("@/utils/error-action", () => ({
  billingUrl: () => "https://readfrog.test/home",
  pricingUrl: (entry: string) => `https://readfrog.test/pricing?entry=${entry}`,
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))

const browsers = vi.hoisted(() => ({ value: [] as SignedInBrowser[] }))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: "user-1" }, session: { id: "current" } } }),
  },
}))

vi.mock("@/utils/auth/signed-in-browsers", () => ({
  listSignedInBrowsers: async () => browsers.value,
  signOutSignedInBrowser: async () => {},
  signOutOtherBrowsers: async () => {},
}))

const SIGNED_IN_BROWSERS = "options.usage.signedInBrowsers.title"
/** The signed-in browsers button, by the name it has whether or not the count has loaded. */
const SIGNED_IN_BROWSERS_NAME = /^options\.usage\.signedInBrowsers\.title( \d+\/8)?$/

function browser(id: string): SignedInBrowser {
  const at = new Date("2026-12-01T10:00:00.000Z")
  return { id, userAgent: null, createdAt: at, updatedAt: at }
}

function render(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderDom(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

function setAccount(overrides: Record<string, unknown>) {
  account.value = {
    state: ACCOUNT_STATE.AUTHED,
    user: { name: "MengXi", email: "reader@example.com", image: null },
    plan: undefined,
    displayName: "MengXi",
    isPending: false,
    logIn: vi.fn<() => void>(),
    logInAnchorRef: { current: null },
    ...overrides,
  }
}

describe("UsageCard", () => {
  const openSpy = vi.spyOn(window, "open")

  beforeEach(() => {
    openSpy.mockReset().mockReturnValue(null)
    features.subtitlesOn = true
    browsers.value = [browser("current"), browser("phone"), browser("laptop")]
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("shows both quota groups whoever is reading", () => {
    setAccount({ plan: "pro" })

    render(<UsageCard />)

    expect(screen.getByTestId("built-in-ai-usage")).toBeInTheDocument()
    expect(screen.getByTestId("ai-subtitles-usage")).toBeInTheDocument()
  })

  it("leaves out the AI subtitles quota when simple mode turned video subtitles off", () => {
    features.subtitlesOn = false
    setAccount({ plan: "pro" })

    render(<UsageCard />)

    expect(screen.getByTestId("built-in-ai-usage")).toBeInTheDocument()
    expect(screen.queryByTestId("ai-subtitles-usage")).not.toBeInTheDocument()
  })

  it("asks a guest to log in for the weekly free quota", () => {
    setAccount({ state: ACCOUNT_STATE.GUEST, user: undefined, displayName: "Guest" })

    render(<UsageCard />)

    expect(screen.getByText("options.usage.notSignedIn")).toBeInTheDocument()
    expect(screen.getByText("options.usage.guest")).toBeInTheDocument()
    expect(screen.getByText("options.usage.footer.logIn")).toBeInTheDocument()
    expect(screen.queryByText("options.usage.manageSubscription")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: SIGNED_IN_BROWSERS_NAME })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "account.login" }))
    expect(account.value.logIn).toHaveBeenCalledTimes(1)
  })

  it("offers a free account the upgrade, opened on pricing in a new tab", () => {
    setAccount({ plan: "free" })

    render(<UsageCard />)

    expect(screen.getByText("MengXi")).toBeInTheDocument()
    expect(screen.getByText("Free")).toBeInTheDocument()
    expect(screen.getByText("reader@example.com")).toBeInTheDocument()
    expect(screen.getByText("options.usage.footer.upgrade")).toBeInTheDocument()
    expect(screen.queryByText("options.usage.manageSubscription")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "options.usage.footer.upgradeAction" }))
    expect(openSpy).toHaveBeenCalledWith(
      "https://readfrog.test/pricing?entry=extension_upgrade",
      "_blank",
    )
  })

  it.each(["pro", "ultra"] as const)(
    "gives a %s subscriber only Manage subscription, and their email instead of a renewal date",
    (plan) => {
      setAccount({ plan })

      render(<UsageCard />)

      expect(screen.getByText("reader@example.com")).toBeInTheDocument()
      expect(screen.queryByText("options.usage.footer.upgrade")).not.toBeInTheDocument()
      expect(screen.queryByText("options.usage.footer.logIn")).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole("button", { name: "options.usage.manageSubscription" }))
      expect(openSpy).toHaveBeenCalledWith("https://readfrog.test/home", "_blank")
    },
  )

  it("prompts nothing while the plan is unknown", () => {
    // Signed in, but the billing lookup is still loading or failed.
    setAccount({ plan: undefined })

    render(<UsageCard />)

    expect(screen.getByText("reader@example.com")).toBeInTheDocument()
    // The signed-in browsers don't depend on the plan.
    const buttons = screen.getAllByRole("button")
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveAccessibleName(SIGNED_IN_BROWSERS_NAME)
  })

  it.each(["free", "pro", "ultra", undefined])(
    "counts the browsers a %s account is signed in on, out of the limit",
    async (plan) => {
      setAccount({ plan })

      render(<UsageCard />)

      const button = screen.getByRole("button", { name: SIGNED_IN_BROWSERS_NAME })
      await vi.waitFor(() => expect(button).toHaveTextContent("3/8"))
      // The visible count is in the button's name too (WCAG 2.5.3, Label in Name).
      expect(button).toHaveAccessibleName(`${SIGNED_IN_BROWSERS} 3/8`)
      // A subscriber still has Manage subscription beside it.
      expect(
        screen.queryByRole("button", { name: "options.usage.manageSubscription" }) !== null,
      ).toBe(plan === "pro" || plan === "ultra")
    },
  )

  it("holds the header in skeletons while the session loads", () => {
    setAccount({ state: ACCOUNT_STATE.LOADING, user: undefined, isPending: true })

    render(<UsageCard />)

    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
    expect(screen.queryByText("MengXi")).not.toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })
})
