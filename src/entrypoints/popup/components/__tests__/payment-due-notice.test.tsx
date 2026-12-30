// @vitest-environment jsdom
import type { BillingPaymentDue } from "@read-frog/api-contract"
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { PaymentDueNotice } from "../payment-due-notice"

const DAY_MS = 24 * 60 * 60 * 1000
const PAY_URL = "https://invoice.stripe.test/i/renewal"
const TITLE = "popup.paymentDue.title(Pro)"

const mocks = vi.hoisted(() => ({
  userId: "u1" as string | null,
  sessionPending: false,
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
      data: mocks.userId === null || mocks.sessionPending ? null : { user: { id: mocks.userId } },
      isPending: mocks.sessionPending,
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

/** Opens the popup once with this renewal due, for what the next popup starts from. */
async function openOnceWith(paymentDue: BillingPaymentDue) {
  mocks.billingStatus.mockResolvedValue({ paymentDue })
  const { unmount } = renderNotice()
  await screen.findByText(TITLE)
  await settle()
  unmount()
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
  mocks.sessionPending = false
})

afterEach(() => {
  fakeBrowser.reset()
  focusManager.setFocused(undefined)
  onlineManager.setOnline(true)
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
    await waitFor(() => expect(mocks.openInNewTab).toHaveBeenCalledExactlyOnceWith(opened))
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
    fireEvent.click(await screen.findByRole("button", { name: "popup.paymentDue.dismiss" }))
    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument())
    third.unmount()

    mocks.userId = "u1"
    const fourth = renderNotice()
    await settle()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    fourth.unmount()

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

  it("closes at once when dismissed offline", async () => {
    mocks.billingStatus.mockResolvedValue({ paymentDue: dueIn(DAY_MS) })
    renderNotice()
    const dismiss = await screen.findByRole("button", { name: "popup.paymentDue.dismiss" })
    await settle()

    onlineManager.setOnline(false)
    fireEvent.click(dismiss)
    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument())
  })

  describe("in the next popup", () => {
    const loading = () => new Promise<never>(() => {})

    it.each(["session", "billing"])("is there while the %s still loads", async (read) => {
      await openOnceWith(dueIn(DAY_MS))
      mocks.sessionPending = read === "session"
      mocks.billingStatus.mockImplementation(loading)
      renderNotice()

      expect(await screen.findByText(TITLE)).toBeInTheDocument()
    })

    it("goes once billing says it is paid, and is not there the time after", async () => {
      await openOnceWith(dueIn(DAY_MS))
      mocks.billingStatus.mockResolvedValue({ paymentDue: null })
      const next = renderNotice()
      await settle()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
      next.unmount()

      mocks.billingStatus.mockImplementation(loading)
      renderNotice()
      await settle()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    })

    it("waits for billing after Pay now, as the renewal is probably paid", async () => {
      mocks.billingStatus.mockResolvedValue({ paymentDue: dueIn(DAY_MS) })
      const { unmount } = renderNotice()
      const pay = await screen.findByRole("button", { name: "popup.paymentDue.action" })
      await settle()
      fireEvent.click(pay)
      await waitFor(() => expect(mocks.openInNewTab).toHaveBeenCalled())
      unmount()

      mocks.billingStatus.mockImplementation(loading)
      renderNotice()
      await settle()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    })

    it("waits for billing when another account is signed in or the deadline has passed", async () => {
      await openOnceWith(dueIn(DAY_MS))
      mocks.billingStatus.mockImplementation(loading)
      mocks.userId = "u2"
      const other = renderNotice()
      await settle()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
      other.unmount()

      mocks.userId = "u1"
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * DAY_MS })
      renderNotice()
      await settle()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    })

    it("is not there when signed out or offline", async () => {
      await openOnceWith(dueIn(DAY_MS))
      onlineManager.setOnline(false)
      const offline = renderNotice()
      await settle()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
      offline.unmount()

      onlineManager.setOnline(true)
      await openOnceWith(dueIn(DAY_MS))
      mocks.userId = null
      renderNotice()
      await settle()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    })
  })
})
