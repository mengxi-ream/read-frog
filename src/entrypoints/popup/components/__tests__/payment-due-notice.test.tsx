// @vitest-environment jsdom
import type { BillingPaymentDue } from "@read-frog/api-contract"
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { PaymentDueNotice } from "../payment-due-notice"

const DAY_MS = 24 * 60 * 60 * 1000
const PAY_URL = "https://invoice.stripe.test/i/renewal"
const TITLE = "popup.paymentDue.title(Pro)"

const mocks = vi.hoisted(() => ({
  userId: "u1" as string | null,
  billingStatus: vi.fn<() => Promise<{ paymentDue: BillingPaymentDue | null }>>(),
  openInNewTab: vi.fn<(url: string) => Promise<void>>(),
}))

vi.mock("@/env", () => ({
  env: { WXT_API_URL: "https://api.readfrog.app", WXT_WEBSITE_URL: "https://readfrog.app" },
}))
vi.mock("@/utils/navigation", () => ({ openInNewTab: mocks.openInNewTab }))
vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, substitutions?: string[]) =>
      substitutions ? `${key}(${substitutions.join()})` : key,
  },
  getUiLocale: () => "en",
}))
vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({
      data: mocks.userId === null ? null : { user: { id: mocks.userId } },
      isPending: false,
      error: null,
    }),
  },
}))
vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    billing: {
      status: {
        queryKey: () => ["billing", "status"],
        queryOptions: (options: object) => ({ ...options, queryFn: () => mocks.billingStatus() }),
      },
    },
  },
}))

function dueIn(ms: number, url: string | null = PAY_URL): BillingPaymentDue {
  return { dueBy: new Date(Date.now() + ms), plan: "pro", url }
}

function renderNotice() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <PaymentDueNotice />
    </QueryClientProvider>,
  )
}

/** Before checking that the notice is not there: gives the reads it waits for time to finish. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

function comeBackIntoView() {
  act(() => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
}

beforeEach(() => {
  mocks.userId = "u1"
})

afterEach(() => {
  fakeBrowser.reset()
  focusManager.setFocused(undefined)
  vi.useRealTimers()
  vi.resetAllMocks()
})

describe("PaymentDueNotice", () => {
  it("gives the deadline the emails give, whatever the reader's time zone", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-02T00:00:00.000Z") })
    // The last instant of 5 January in UTC−12, already the 6th in Asia.
    const paymentDue = { ...dueIn(0), dueBy: new Date("2027-01-06T11:59:59.999Z") }
    mocks.billingStatus.mockResolvedValue({ paymentDue })
    renderNotice()

    expect(await screen.findByText(TITLE)).toBeInTheDocument()
    expect(screen.getByText("popup.paymentDue.description(Jan 5, 2027)")).toBeInTheDocument()
  })

  it.each([
    ["the payment link", PAY_URL, PAY_URL],
    ["Settings > Billing without one", null, "https://readfrog.app/home?settings=billing"],
  ])("opens %s, and stays until the renewal is paid", async (_name, url, opened) => {
    mocks.billingStatus.mockResolvedValue({ paymentDue: dueIn(DAY_MS, url) })
    renderNotice()

    fireEvent.click(await screen.findByRole("button", { name: "popup.paymentDue.action" }))
    expect(mocks.openInNewTab).toHaveBeenCalledExactlyOnceWith(opened)
    expect(screen.getByText(TITLE)).toBeInTheDocument()

    mocks.billingStatus.mockResolvedValue({ paymentDue: null })
    comeBackIntoView()
    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument())
  })

  it("stays closed for the deadline it was closed on, and comes back for another", async () => {
    const paymentDue = dueIn(DAY_MS)
    mocks.billingStatus.mockResolvedValue({ paymentDue })
    const first = renderNotice()
    fireEvent.click(await screen.findByRole("button", { name: "popup.paymentDue.dismiss" }))
    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument())
    first.unmount()

    const second = renderNotice()
    await settle()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    second.unmount()

    // Another account whose renewal failed on the same day.
    mocks.userId = "u2"
    const third = renderNotice()
    expect(await screen.findByText(TITLE)).toBeInTheDocument()
    third.unmount()

    mocks.userId = "u1"
    mocks.billingStatus.mockResolvedValue({ paymentDue: dueIn(31 * DAY_MS) })
    renderNotice()
    expect(await screen.findByText(TITLE)).toBeInTheDocument()
  })

  it("is gone once the deadline has passed, though the server still sends the renewal", async () => {
    mocks.billingStatus.mockResolvedValue({ paymentDue: dueIn(-1) })
    renderNotice()

    await settle()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("shows nothing when no renewal failed or the status can't be read", async () => {
    mocks.billingStatus.mockResolvedValue({ paymentDue: null })
    const paid = renderNotice()
    await settle()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    paid.unmount()

    mocks.billingStatus.mockRejectedValue(new Error("billing is down"))
    renderNotice()
    await settle()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("hides when a later read fails, since it may have been paid by then", async () => {
    mocks.billingStatus.mockResolvedValue({ paymentDue: dueIn(DAY_MS) })
    renderNotice()
    expect(await screen.findByText(TITLE)).toBeInTheDocument()

    mocks.billingStatus.mockRejectedValue(new Error("billing is down"))
    comeBackIntoView()
    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument())
  })

  it("asks nothing and shows nothing when signed out", async () => {
    mocks.userId = null
    mocks.billingStatus.mockResolvedValue({ paymentDue: dueIn(DAY_MS) })
    renderNotice()

    await settle()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(mocks.billingStatus).not.toHaveBeenCalled()
  })
})
