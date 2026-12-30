// @vitest-environment jsdom
import type { SignedInBrowser } from "@/utils/auth/signed-in-browsers"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render as renderDom, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { UsageCard } from "@/entrypoints/options/pages/usage/usage-card"

const ACCOUNT_STATE = vi.hoisted(() => ({
  LOADING: "loading",
  GUEST: "guest",
  CHECK_FAILED: "checkFailed",
  AUTHED: "authed",
}))

const account = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}))

vi.mock("@/hooks/use-feature-on", () => ({
  useFeatureOn: () => true,
}))

vi.mock("@/components/user-account-menu/shared", () => ({
  ACCOUNT_STATE,
  AccountAvatar: () => <span data-testid="avatar" />,
  RetryCheckButton: () => <button type="button">account.checkFailedRetry</button>,
  useUserAccountMenu: () => account.value,
}))

vi.mock("@/components/usage/built-in-ai-usage", () => ({
  BuiltInAiUsage: (props: { sessionCheckFailed: boolean }) => (
    <div data-testid="quota" data-check-failed={props.sessionCheckFailed} />
  ),
}))

vi.mock("@/components/usage/ai-subtitles-usage", () => ({
  AiSubtitlesUsage: (props: { sessionCheckFailed: boolean }) => (
    <div data-testid="quota" data-check-failed={props.sessionCheckFailed} />
  ),
}))

vi.mock("@/components/usage/manga-usage", () => ({
  MangaUsageSection: (props: { sessionCheckFailed: boolean }) => (
    <div data-testid="quota" data-check-failed={props.sessionCheckFailed} />
  ),
}))

vi.mock("@/utils/error-action", () => ({
  billingUrl: () => "https://readfrog.test/home",
  pricingUrl: (entry: string) => `https://readfrog.test/pricing?entry=${entry}`,
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: "user-1" }, session: { id: "current" } } }),
  },
}))

vi.mock("@/utils/auth/signed-in-browsers", () => ({
  listSignedInBrowsers: async (): Promise<SignedInBrowser[]> => [],
  signOutSignedInBrowser: async () => {},
  signOutOtherBrowsers: async () => {},
}))

/** The signed-in browsers button, by the name it has whether or not the count has loaded. */
const SIGNED_IN_BROWSERS_NAME = /^options\.usage\.signedInBrowsers\.title( \d+\/8)?$/

function render(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderDom(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

/** Whether each quota is told that the sign-in check failed. */
const quotasCheckFailed = () =>
  screen.getAllByTestId("quota").map((quota) => quota.dataset.checkFailed)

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
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("asks a guest to log in for the weekly free quota", () => {
    setAccount({ state: ACCOUNT_STATE.GUEST, user: undefined, displayName: "Guest" })

    render(<UsageCard />)

    expect(screen.getByText("options.usage.notSignedIn")).toBeInTheDocument()
    expect(screen.getByText("options.usage.guest")).toBeInTheDocument()
    expect(screen.getByText("options.usage.footer.logIn")).toBeInTheDocument()
    expect(screen.queryByText("options.usage.manageSubscription")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: SIGNED_IN_BROWSERS_NAME })).not.toBeInTheDocument()
    expect(quotasCheckFailed()).toEqual(["false", "false", "false"])

    fireEvent.click(screen.getByRole("button", { name: "account.login" }))
    expect(account.value.logIn).toHaveBeenCalledTimes(1)
  })

  it("says the sign-in check failed and offers a retry, instead of an account named Guest", () => {
    setAccount({ state: ACCOUNT_STATE.CHECK_FAILED, user: undefined, displayName: "Guest" })

    render(<UsageCard />)

    expect(screen.getByText("account.checkFailed")).toBeInTheDocument()
    expect(screen.queryByText("Guest")).not.toBeInTheDocument()
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "account.checkFailedRetry",
    ])
    expect(quotasCheckFailed()).toEqual(["true", "true", "true"])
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
})
