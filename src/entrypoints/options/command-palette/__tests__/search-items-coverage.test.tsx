// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { MemoryRouter } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ThemeProvider } from "@/components/providers/theme-provider"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { lastMangaAccessAtom } from "@/utils/atoms/manga-access"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import App from "../../app"
import { ROUTE_DEFS } from "../../app-sidebar/nav-items"
import { SEARCH_ITEMS } from "../search-items"

// The tests' i18n returns each key as its text, so a heading reads as the key it shows. Some
// pages also import the locale files, whose text these tests don't need.
vi.mock("@/utils/i18n/resources", () => ({
  resources: {},
  DEFAULT_UI_LOCALE: "en",
  SUPPORTED_UI_LOCALES: ["en"],
}))

// The subtitle style previews replace a stylesheet while jsdom still holds an earlier replace.
vi.mock("@/utils/host/translate/ui/style-injector", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/host/translate/ui/style-injector")>()),
  ensureSubtitlesCustomCSS: async () => {},
}))

// The AI action cards measure whether a name is cut short, which jsdom has nothing for.
vi.stubGlobal(
  "ResizeObserver",
  class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

const SEARCHABLE_KEYS = new Set(
  SEARCH_ITEMS.flatMap((item) => [item.titleKey, item.pageKey, item.sectionKey]),
)
const SEARCHABLE_IDS = new Set(SEARCH_ITEMS.map((item) => item.sectionId))
const SEARCHABLE_ROUTES = new Set(SEARCH_ITEMS.map((item) => item.route))

// One row per AI action, named after it: the actions are the user's list, not settings.
const ACTION_NAME_PREFIX = "options.selectionToolbar.customActions.templates."

// The first page rendered loads the whole options app, which takes over five seconds
// when every worker is busy.
const PAGE_LOAD_TIMEOUT_MS = 15_000

const PAGE_PATHS = ROUTE_DEFS.map((def) => def.path).filter((path) => !path.includes(":"))

async function renderPage(path: string) {
  const store = createStore()
  store.set(configAtom, DEFAULT_CONFIG)
  // Or the manga pages would send the test to the settings home.
  store.set(lastMangaAccessAtom, true)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <TooltipProvider>
            <MemoryRouter initialEntries={[path]}>
              <App />
            </MemoryRouter>
          </TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </Provider>,
  )
  await screen.findByRole("heading", { level: 1 }, { timeout: PAGE_LOAD_TIMEOUT_MS })
}

/** The heading's own words, without a badge or button rendered inside it. */
function ownText(heading: Element) {
  return Array.from(heading.childNodes, (node) =>
    node.nodeType === Node.TEXT_NODE ? node.textContent : "",
  )
    .join("")
    .trim()
}

/**
 * Found by its own words, or because a search item points at it (a row titled with its section),
 * or because it opens a page whose settings are found (a "Manage …" row).
 */
function isReachable(heading: Element, key: string) {
  if (SEARCHABLE_KEYS.has(key)) return true
  for (let element = heading.parentElement; element; element = element.parentElement) {
    if (element.id && SEARCHABLE_IDS.has(element.id)) return true
  }
  const opens = heading.closest("a")?.getAttribute("href")
  return opens !== null && opens !== undefined && SEARCHABLE_ROUTES.has(opens)
}

describe("settings search", () => {
  afterEach(() => {
    cleanup()
  })

  it.each(PAGE_PATHS)(
    "finds every page, section and row heading on %s",
    async (path) => {
      await renderPage(path)

      const unreachable = Array.from(document.querySelectorAll("h1, h2, h3"))
        .map((heading) => ({ heading, key: ownText(heading) }))
        .filter(
          ({ key }) => /^[a-z]\w*(?:\.\w+)+$/i.test(key) && !key.startsWith(ACTION_NAME_PREFIX),
        )
        .filter(({ heading, key }) => !isReachable(heading, key))
        .map(({ key }) => key)

      expect(unreachable).toEqual([])
    },
    PAGE_LOAD_TIMEOUT_MS + 5000,
  )
})
