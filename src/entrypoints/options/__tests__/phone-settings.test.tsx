// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { MemoryRouter, useLocation } from "react-router"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SidebarProvider } from "@/components/ui/base-ui/sidebar"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import App from "../app"
import { hasPage, ROUTE_DEFS } from "../app-sidebar/nav-items"
import { ToolsNav } from "../app-sidebar/tools-nav"
import { commandPaletteOpenAtom } from "../command-palette/atoms"
import { SEARCH_ITEMS } from "../command-palette/search-items"
import { SettingsSearch } from "../command-palette/settings-search"

vi.mock("@/utils/i18n/resources", () => ({
  resources: {},
  DEFAULT_UI_LOCALE: "en",
  SUPPORTED_UI_LOCALES: ["en"],
}))
vi.mock("../pages/preference", () => ({ PreferencePage: () => <p>preference page</p> }))
vi.mock("../pages/shortcuts", () => ({ ShortcutsPage: () => <p>shortcuts page</p> }))
vi.mock("../pages/context-menu", () => ({ ContextMenuPage: () => <p>context menu page</p> }))

const FIREFOX_ANDROID = "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0"
const LEFT_OUT = ["/context-menu", "/preference/shortcuts"]

function Address() {
  const { pathname, search } = useLocation()
  return <output>{pathname + search}</output>
}

function show(address: string, node: React.ReactNode) {
  const store = createStore()
  store.set(configAtom, DEFAULT_CONFIG)
  store.set(commandPaletteOpenAtom, true)
  render(
    <Provider store={store}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[address]}>
          <SidebarProvider>{node}</SidebarProvider>
          <Address />
        </MemoryRouter>
      </QueryClientProvider>
    </Provider>,
  )
}

/** The titles the search lists with nothing typed: everything it can find. */
function foundTitles() {
  return new Set(screen.getAllByRole("option").map((option) => option.textContent))
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.scrollTo = () => {}
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("the settings on a phone", () => {
  beforeEach(() => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(FIREFOX_ANDROID)
  })

  it("leaves out the pages a phone can't use", () => {
    expect(ROUTE_DEFS.map(({ path }) => path).filter((path) => !hasPage(path))).toEqual(LEFT_OUT)
  })

  it.each([...LEFT_OUT, "/shortcuts?section=node-translation-hotkey"])(
    "opens Preferences for a link to %s",
    async (address) => {
      show(address, <App />)

      expect(await screen.findByText("preference page")).toBeDefined()
      expect(screen.getByRole("status").textContent).toBe("/preference")
    },
  )

  it("finds nothing on those pages, nor Google Drive sync, in the search", async () => {
    show("/", <SettingsSearch />)

    await waitFor(() => expect(foundTitles().size).toBeGreaterThan(0))
    const leftOut = SEARCH_ITEMS.filter(
      ({ route, sectionId }) => LEFT_OUT.includes(route) || sectionId === "google-drive-sync",
    )
    const elsewhere = new Set(
      SEARCH_ITEMS.filter((item) => !leftOut.includes(item)).map(({ titleKey }) => titleKey),
    )
    const found = foundTitles()
    expect(leftOut.length).toBeGreaterThan(LEFT_OUT.length)
    expect(
      leftOut
        .map(({ titleKey }) => titleKey)
        .filter((title) => found.has(title) && !elsewhere.has(title)),
    ).toEqual([])
  })

  it("lists none of them in the sidebar", () => {
    show("/floating-button", <ToolsNav />)

    const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"))
    expect(links).toContain("/floating-button")
    expect(links.filter((href) => LEFT_OUT.includes(href ?? ""))).toEqual([])
  })
})

describe("the settings in a computer's browser, however narrow its window", () => {
  it("have every page", async () => {
    expect(ROUTE_DEFS.filter(({ path }) => !hasPage(path))).toEqual([])
    show("/preference/shortcuts?section=node-translation-hotkey", <App />)

    expect(await screen.findByText("shortcuts page")).toBeDefined()
  })
})
