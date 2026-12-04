// @vitest-environment jsdom
import type { GiftStatus } from "@read-frog/api-contract"
import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { Fragment } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { GiftDialog } from "../gift-dialog"

const markDialogShownMock = vi.fn<() => Promise<{ success: true }>>(async () => ({ success: true }))
let giftStatus: GiftStatus | undefined

vi.mock("#imports", () => ({
  i18n: { t: (key: string) => key },
}))

vi.mock("react-router", () => ({
  useNavigate: () => vi.fn<() => void>(),
}))

vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    gift: {
      markDialogShown: {
        mutationOptions: (options: object) => ({ ...options, mutationFn: markDialogShownMock }),
      },
    },
  },
}))

vi.mock("../use-gift-status", () => ({
  useGiftStatus: () => ({ status: giftStatus, isPending: false, isError: false }),
}))

vi.mock("../gift-album", () => ({
  GiftAlbum: () => <div />,
}))

vi.mock("@/components/ui/base-ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <>{children}</> : null,
  DialogContent: ({ children }: { children: ReactNode }) => (
    <div data-testid="gift-dialog">{children}</div>
  ),
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: ReactNode }) => <p>{children}</p>,
}))

const eligible: GiftStatus = {
  eligible: true,
  plan: "pro",
  slots: 2,
  invites: [],
  showDialog: true,
  showDot: true,
  opensAt: new Date("2026-10-14T00:00:00Z"),
  closesAt: new Date("2027-10-14T00:00:00Z"),
  nextSlotsAt: new Date("2027-10-14T00:00:00Z"),
}

afterEach(() => {
  cleanup()
  markDialogShownMock.mockClear()
})

describe("GiftDialog", () => {
  it("opens once per page load, even when the app remounts under a new UI language", async () => {
    giftStatus = eligible
    const store = createStore()
    const queryClient = new QueryClient()
    // The locale boundary re-keys everything below the providers when the UI language changes.
    const app = (language: string) => (
      <QueryClientProvider client={queryClient}>
        <Provider store={store}>
          <Fragment key={language}>
            <GiftDialog />
          </Fragment>
        </Provider>
      </QueryClientProvider>
    )

    const { rerender } = render(app("en"))
    expect(await screen.findByTestId("gift-dialog")).toBeTruthy()

    // The cached status still asks for the dialog: the server's answer has not been refetched.
    rerender(app("zh-CN"))
    expect(screen.queryByTestId("gift-dialog")).toBeNull()
    await vi.waitFor(() => expect(markDialogShownMock).toHaveBeenCalledTimes(1))
  })
})
