// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { MemoryRouter, useLocation } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { SidebarProvider } from "@/components/ui/base-ui/sidebar"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { lastMangaAccessAtom } from "@/utils/atoms/manga-access"
import { CONFIG_SCHEMA_VERSION, DEFAULT_CONFIG } from "@/utils/constants/config"
import { sendMessage } from "@/utils/message"
import App from "../../../app"
import { ReadAndTranslateNav } from "../../../app-sidebar/read-and-translate-nav"

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(type: string) => Promise<unknown>>(),
  onMessage: vi.fn<() => () => void>(),
}))
vi.mock("@/utils/auth/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "reader" } }, isPending: false }) },
}))
vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key }, getUiLocale: () => "en" }))
vi.mock("../../preference", () => ({ PreferencePage: () => <h1>home</h1> }))
vi.mock("../../advanced/simple-mode", () => ({ SimpleModePage: () => <h1>simple mode</h1> }))

function LocationProbe() {
  const { pathname, search } = useLocation()
  return <output>{pathname + search}</output>
}

/** The server's answer once `answer` is called; until then the page has the last one to go by. */
let answer: (allowed: boolean) => void

async function openMangaPage({ last = false, on = true } = {}) {
  const config = { ...DEFAULT_CONFIG, manga: { ...DEFAULT_CONFIG.manga, enabled: on } }
  await storage.setItem("local:config", config)
  await storage.setMeta("local:config", { schemaVersion: CONFIG_SCHEMA_VERSION })
  const store = createStore()
  store.set(configAtom, config)
  store.set(lastMangaAccessAtom, last)
  render(
    <Provider store={store}>
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <SidebarProvider>
            <MemoryRouter initialEntries={["/manga"]}>
              <ReadAndTranslateNav />
              <App />
              <LocationProbe />
            </MemoryRouter>
          </SidebarProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </Provider>,
  )
}

const sidebarRow = () => screen.queryByRole("link", { name: "options.manga.title" })
const pageTitle = () => screen.findByRole("heading", { level: 1 })

beforeEach(() => {
  vi.mocked(sendMessage).mockImplementation(((type: string) =>
    type === "getMangaAccess"
      ? new Promise((resolve) => {
          answer = resolve
        })
      : Promise.resolve({ kind: "signedOut" })) as unknown as typeof sendMessage)
})

describe("manga's settings", () => {
  it("are there for an account the server lets in, before it answers where it did last time", async () => {
    await openMangaPage({ last: true })
    expect(await pageTitle()).toHaveTextContent("options.manga.title")
    expect(sidebarRow()).toBeInTheDocument()
    answer(true)
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith("fetchMangaUsage"))
    expect(sidebarRow()).toBeInTheDocument()
  })

  it.each([
    ["never let in", false],
    ["let in until now", true],
  ])("are not there for an account the server refuses, %s", async (_, last) => {
    await openMangaPage({ last })
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith("getMangaAccess", { fresh: true }))
    // Nobody is sent away before the server has spoken.
    expect(screen.getByRole("status")).toHaveTextContent("/manga")
    answer(false)
    expect(await screen.findByRole("heading", { name: "home" })).toBeInTheDocument()
    expect(sidebarRow()).toBeNull()
  })

  it("give way to the switch that brings them back while simple mode has manga off", async () => {
    await openMangaPage({ last: true, on: false })
    expect(await screen.findByRole("heading", { name: "simple mode" })).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent(
      "/advanced/simple-mode?section=simple-mode-manga",
    )
    expect(sidebarRow()).toBeNull()
  })
})
