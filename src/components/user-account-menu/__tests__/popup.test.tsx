// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { UserAccountMenuPopup } from "../popup"

const NAME = "Lena Fischer-Montgomery"
const EMAIL = "lena@example.com"

const state = vi.hoisted(() => ({ signedIn: true }))

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/auth/host-permission", () => ({
  hasAccountHostPermission: async () => true,
  requestAccountHostPermission: async () => true,
}))
vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({
      data: state.signedIn ? { user: { id: "u1", name: NAME, email: EMAIL, image: null } } : null,
      isPending: false,
      refetch: vi.fn<() => Promise<void>>(),
    }),
    signOut: vi.fn<() => Promise<{ error: null }>>(),
  },
}))
vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    billing: {
      status: {
        queryKey: () => ["billing", "status"],
        queryOptions: (options: object) => ({ ...options, queryFn: async () => ({ plan: "pro" }) }),
      },
    },
  },
}))

function renderMenu() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <UserAccountMenuPopup />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  state.signedIn = true
})

describe("UserAccountMenuPopup", () => {
  it("shows just the avatar, and names the account and its plan on hover", async () => {
    renderMenu()
    const account = screen.getByRole("button", { name: NAME })
    fireEvent.mouseEnter(account)
    fireEvent.mouseMove(account)

    const tooltip = (await screen.findByText(NAME)).closest<HTMLElement>(
      "[data-slot=tooltip-content]",
    )!
    expect(await within(tooltip).findByText("Pro")).toBeInTheDocument()
    // The initials stand in for the missing picture: no name and no plan beside them.
    expect(account).toHaveTextContent(/^LF$/)
  })

  it("opens the menu with the name, plan and email", async () => {
    renderMenu()
    fireEvent.click(screen.getByRole("button", { name: NAME }))

    const menu = (await screen.findByText(EMAIL)).closest<HTMLElement>(
      "[data-slot=dropdown-menu-content]",
    )!
    expect(within(menu).getByText(NAME)).toBeInTheDocument()
    expect(await within(menu).findByText("Pro")).toBeInTheDocument()
    expect(within(menu).getByText("account.logout")).toBeInTheDocument()
  })

  it("signed out, shows the avatar and Log in without a Guest label", () => {
    state.signedIn = false
    renderMenu()

    expect(screen.getByRole("button", { name: "account.login" })).toBeInTheDocument()
    expect(screen.queryByText("Guest")).not.toBeInTheDocument()
  })
})
