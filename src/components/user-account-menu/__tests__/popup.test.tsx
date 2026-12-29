// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createAuthClient } from "better-auth/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SidebarProvider } from "@/components/ui/base-ui/sidebar"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { UserAccountMenuPopup } from "../popup"
import { UserAccountMenuSidePanel } from "../side-panel"
import { UserAccountMenuSidebar } from "../sidebar"

const NAME = "Lena Fischer-Montgomery"
const USER = { id: "u1", name: NAME, email: "lena@example.com", image: null }

const mocks = vi.hoisted(() => ({
  authClient: null as unknown,
  /** Every get-session request the menu makes, whatever asked for it. */
  getSession: vi.fn<() => Promise<Response>>(),
  hasHostPermission: vi.fn<() => Promise<boolean>>(),
}))

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/auth/host-permission", () => ({
  hasAccountHostPermission: mocks.hasHostPermission,
  requestAccountHostPermission: async () => true,
}))
// The real client, as what it does with a failed check and a second one is what the menu reads.
vi.mock("@/utils/auth/auth-client", () => ({
  get authClient() {
    return mocks.authClient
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

function answer(status: number, body: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  )
}
const signedIn = () => answer(200, { session: { id: "s1", userId: "u1" }, user: USER })
const signedOut = () => answer(200, null)
const serverError = () => answer(500, { message: "down" })
const noConnection = () => Promise.reject(new TypeError("Failed to fetch"))

function renderMenu(menu = <UserAccountMenuPopup />) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>{menu}</TooltipProvider>
    </QueryClientProvider>,
  )
}

const queryTooltip = () => document.querySelector("[data-slot=tooltip-content][data-open]")
const findRetry = () => screen.findByRole("button", { name: /account\.checkFailedRetry/ })
const queryLogIn = () => screen.queryByRole("button", { name: "account.login" })

beforeEach(() => {
  mocks.hasHostPermission.mockResolvedValue(true)
  // A client outlives its test by a second, so each test counts its own client's requests.
  const getSession = vi.fn<() => Promise<Response>>()
  mocks.getSession = getSession
  mocks.authClient = createAuthClient({
    baseURL: "https://api.example.com",
    fetchOptions: { customFetchImpl: () => getSession() },
  })
})

afterEach(() => {
  onlineManager.setOnline(true)
  vi.resetAllMocks()
})

describe("UserAccountMenuPopup", () => {
  it("signed out, shows the avatar and Log in without a Guest label", async () => {
    mocks.getSession.mockImplementation(signedOut)
    renderMenu()

    expect(await screen.findByRole("button", { name: "account.login" })).toBeInTheDocument()
    expect(screen.queryByText("Guest")).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it.each([
    ["a server error", serverError],
    ["too many requests", () => answer(429, {})],
    ["no connection", noConnection],
  ])(
    "after %s, says the check failed instead of Log in, and does not ask again",
    async (_, fail) => {
      mocks.getSession.mockImplementation(fail)
      renderMenu()

      expect(await findRetry()).toBeEnabled()
      expect(screen.getByRole("alert")).toHaveTextContent("account.checkFailed")
      expect(queryLogIn()).not.toBeInTheDocument()

      await act(() => new Promise((resolve) => setTimeout(resolve, 300)))
      expect(mocks.getSession).toHaveBeenCalledTimes(1)
    },
  )

  it("shows Log in when the server says the session is over", async () => {
    mocks.getSession.mockImplementation(() => answer(401, {}))
    renderMenu()

    expect(await screen.findByRole("button", { name: "account.login" })).toBeInTheDocument()
  })

  it("says the check failed offline too, where react-query would hold the site access query", async () => {
    onlineManager.setOnline(false)
    mocks.getSession.mockImplementation(noConnection)
    renderMenu()

    expect(await findRetry()).toBeInTheDocument()
  })

  it("keeps Log in while site access is withheld, as a retry can't help there", async () => {
    mocks.hasHostPermission.mockResolvedValue(false)
    mocks.getSession.mockImplementation(noConnection)
    renderMenu()

    expect(await screen.findByRole("button", { name: "account.login" })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("asks once per retry, stays busy meanwhile, and says so again when it fails", async () => {
    mocks.getSession.mockImplementation(serverError)
    renderMenu()
    const retry = await findRetry()
    act(() => retry.focus())
    await waitFor(() => expect(queryTooltip()).toHaveTextContent("account.checkFailed"))

    let respond = (_response: Response) => {}
    mocks.getSession.mockReturnValue(new Promise((resolve) => (respond = resolve)))
    fireEvent.click(retry)
    await waitFor(() => expect(retry).toHaveAttribute("aria-disabled", "true"))
    fireEvent.click(retry)
    expect(queryTooltip()).not.toBeInTheDocument()
    // Gone, so that a screen reader reads it out again when it comes back.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(mocks.getSession).toHaveBeenCalledTimes(2)

    respond(await serverError())
    await waitFor(() => expect(retry).not.toHaveAttribute("aria-disabled", "true"))
    expect(screen.getByRole("alert")).toBeInTheDocument()
    expect(queryTooltip()).toBeInTheDocument()
    expect(mocks.getSession).toHaveBeenCalledTimes(2)
  })

  it("keeps the reason closed after a failed retry the reader has moved away from", async () => {
    mocks.getSession.mockImplementation(serverError)
    renderMenu()
    const retry = await findRetry()
    act(() => retry.focus())
    await waitFor(() => expect(queryTooltip()).toBeInTheDocument())

    fireEvent.click(retry)
    await waitFor(() => expect(retry).toHaveAttribute("aria-disabled", "true"))
    act(() => retry.blur())
    await waitFor(() => expect(retry).not.toHaveAttribute("aria-disabled", "true"))

    expect(screen.getByRole("alert")).toBeInTheDocument()
    expect(queryTooltip()).not.toBeInTheDocument()
  })

  it("frees Retry once a newer check fails, while the request it replaced still hangs", async () => {
    mocks.getSession.mockImplementation(serverError)
    renderMenu()
    const retry = await findRetry()

    mocks.getSession.mockReturnValueOnce(new Promise(() => {}))
    fireEvent.click(retry)
    await waitFor(() => expect(mocks.getSession).toHaveBeenCalledTimes(2))
    // The connection came back: better-auth asks again and drops the hanging request.
    fireEvent(window, new Event("offline"))
    fireEvent(window, new Event("online"))
    await waitFor(() => expect(mocks.getSession).toHaveBeenCalledTimes(3))

    await waitFor(() => expect(retry).not.toHaveAttribute("aria-disabled", "true"))
    fireEvent.click(retry)
    await waitFor(() => expect(mocks.getSession).toHaveBeenCalledTimes(4))
  })

  it.each([
    ["the account", signedIn, NAME],
    ["Log in", signedOut, "account.login"],
  ])("shows %s when that is what a retry finds", async (_, succeed, name) => {
    mocks.getSession.mockImplementation(serverError)
    renderMenu()
    const retry = await findRetry()

    mocks.getSession.mockImplementation(succeed)
    fireEvent.click(retry)

    expect(await screen.findByRole("button", { name })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(mocks.getSession).toHaveBeenCalledTimes(2)
  })
})

describe("the other account menus", () => {
  it.each([
    [
      "options sidebar",
      <SidebarProvider key="sidebar">
        <UserAccountMenuSidebar />
      </SidebarProvider>,
    ],
    ["side panel", <UserAccountMenuSidePanel key="side-panel" menuSide="left" />],
  ])("offers a retry in the %s too, not Log in", async (_, menu) => {
    mocks.getSession.mockImplementation(serverError)
    renderMenu(menu)
    const retry = await findRetry()
    expect(retry).toHaveAccessibleName(/account\.checkFailed(?!Retry)/)
    expect(queryLogIn()).not.toBeInTheDocument()

    mocks.getSession.mockImplementation(signedIn)
    fireEvent.click(retry)
    expect(await screen.findByRole("button", { name: new RegExp(NAME) })).toBeInTheDocument()
  })
})
