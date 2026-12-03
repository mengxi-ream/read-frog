// @vitest-environment jsdom
import type { SignedInBrowser } from "@/utils/auth/signed-in-browsers"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SignedInBrowsersButton } from "@/entrypoints/options/pages/usage/signed-in-browsers"

const api = vi.hoisted(() => ({
  list: vi.fn<() => Promise<SignedInBrowser[]>>(),
  signOut: vi.fn<(id: string) => Promise<void>>(),
  signOutOthers: vi.fn<() => Promise<void>>(),
}))

vi.mock("@/utils/auth/signed-in-browsers", () => ({
  listSignedInBrowsers: api.list,
  signOutSignedInBrowser: api.signOut,
  signOutOtherBrowsers: api.signOutOthers,
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: "user-1" }, session: { id: "current" } } }),
  },
}))

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, values?: Array<string | number>) =>
      values?.length ? `${key}:${values.join(",")}` : key,
  },
  getUiLocale: () => "en",
}))

const T = "options.usage.signedInBrowsers"
/** The header button, by the name it has whether or not the count has loaded. */
const BUTTON_NAME = /^options\.usage\.signedInBrowsers\.title( \d+\/8)?$/
const MAC_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1"
const WINDOWS_FIREFOX =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:161.0) Gecko/20100101 Firefox/161.0"

function browser(id: string, userAgent: string | null, lastUsed: string): SignedInBrowser {
  return {
    id,
    userAgent,
    createdAt: new Date("2026-11-01T10:00:00.000Z"),
    updatedAt: new Date(lastUsed),
  }
}

const CURRENT = browser("current", MAC_CHROME, "2026-11-01T10:00:00.000Z")
const PHONE = browser("phone", IPHONE_SAFARI, "2026-11-30T10:00:00.000Z")
const LAPTOP = browser("laptop", WINDOWS_FIREFOX, "2026-11-20T10:00:00.000Z")
const UNKNOWN = browser("unknown", null, "2026-11-25T10:00:00.000Z")

function renderButton() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <SignedInBrowsersButton />
    </QueryClientProvider>,
  )
}

async function openDialog() {
  const button = screen.getByRole("button", { name: BUTTON_NAME })
  await vi.waitFor(() => expect(button).toHaveTextContent(/\d\/8/))
  fireEvent.click(button)
  return await screen.findByRole("dialog")
}

/** Each row's browser name, as the reader sees it. */
async function rowNames(dialog: HTMLElement) {
  return await vi.waitFor(() => {
    const rows = within(dialog).getAllByRole("listitem")
    return rows.map((row) => row.querySelector("p span")?.textContent)
  })
}

describe("SignedInBrowsersButton", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.list.mockResolvedValue([LAPTOP, CURRENT, UNKNOWN, PHONE])
    api.signOut.mockResolvedValue(undefined)
    api.signOutOthers.mockResolvedValue(undefined)
  })

  it("lists the current browser first, then the most recently used", async () => {
    renderButton()

    const dialog = await openDialog()

    expect(within(dialog).getByText(`${T}.title`)).toBeInTheDocument()
    expect(within(dialog).getByText("4/8")).toBeInTheDocument()
    expect(within(dialog).getByText(`${T}.description:8`)).toBeInTheDocument()
    expect(await rowNames(dialog)).toEqual([
      "Chrome · macOS",
      "Safari · iPhone",
      `${T}.unknownBrowser`,
      "Firefox · Windows",
    ])
  })

  it("marks the current browser and offers no sign-out for it", async () => {
    renderButton()

    const dialog = await openDialog()
    await rowNames(dialog)
    const [current, ...others] = within(dialog).getAllByRole("listitem")

    expect(within(current!).getByText(`${T}.current`)).toBeInTheDocument()
    expect(within(current!).queryByRole("button")).not.toBeInTheDocument()
    // The current browser is in use now, whatever its record says.
    expect(
      within(current!).getByText(/lastActive:options\.usage\.signedInBrowsers\.today /),
    ).toBeInTheDocument()
    for (const row of others) {
      expect(within(row).queryByText(`${T}.current`)).not.toBeInTheDocument()
      expect(within(row).getByRole("button", { name: /signOutLabel:/ })).toHaveTextContent(
        `${T}.signOut`,
      )
    }
  })

  it("signs out the browser in that row, then shows the list and count without it", async () => {
    renderButton()
    const dialog = await openDialog()
    await rowNames(dialog)
    api.list.mockResolvedValue([LAPTOP, CURRENT, UNKNOWN])

    fireEvent.click(
      within(dialog).getByRole("button", { name: `${T}.signOutLabel:Safari · iPhone` }),
    )

    await vi.waitFor(() =>
      expect(within(dialog).queryByText("Safari · iPhone")).not.toBeInTheDocument(),
    )
    expect(api.signOut).toHaveBeenCalledWith("phone", expect.anything())
    expect(within(dialog).getByText("3/8")).toBeInTheDocument()
    // Behind the open dialog, so out of the accessibility tree for now.
    expect(screen.getByRole("button", { name: BUTTON_NAME, hidden: true })).toHaveTextContent("3/8")
  })

  it("signs out every other browser, leaving only this one", async () => {
    renderButton()
    const dialog = await openDialog()
    await rowNames(dialog)
    api.list.mockResolvedValue([CURRENT])

    fireEvent.click(within(dialog).getByRole("button", { name: `${T}.signOutOthers` }))

    await vi.waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(1))
    expect(api.signOutOthers).toHaveBeenCalledOnce()
    expect(api.signOut).not.toHaveBeenCalled()
    // Nothing left to sign out.
    expect(
      within(dialog).queryByRole("button", { name: `${T}.signOutOthers` }),
    ).not.toBeInTheDocument()
    // Behind the open dialog, so out of the accessibility tree for now.
    expect(screen.getByRole("button", { name: BUTTON_NAME, hidden: true })).toHaveTextContent("1/8")
  })

  it("says so when the list can't load", async () => {
    api.list.mockRejectedValue(new Error("offline"))
    renderButton()

    fireEvent.click(screen.getByRole("button", { name: BUTTON_NAME }))
    const dialog = await screen.findByRole("dialog")

    expect(await within(dialog).findByText(`${T}.loadError`)).toBeInTheDocument()
    expect(within(dialog).queryAllByRole("listitem")).toHaveLength(0)
  })

  it("keeps a list it already has when reading it again fails", async () => {
    renderButton()
    const dialog = await openDialog()
    await rowNames(dialog)
    api.list.mockRejectedValue(new Error("offline"))

    fireEvent.click(
      within(dialog).getByRole("button", { name: `${T}.signOutLabel:Safari · iPhone` }),
    )

    await vi.waitFor(() => expect(api.list).toHaveBeenCalledTimes(3))
    expect(await rowNames(dialog)).toHaveLength(4)
    expect(within(dialog).queryByText(`${T}.loadError`)).not.toBeInTheDocument()
  })
})
