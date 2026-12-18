// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { atom, createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { toastManager } from "@/components/ui/base-ui/toast"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { PopupTiles } from ".."

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(...args: any[]) => Promise<unknown>>(),
  openLogIn: vi.fn<() => void>(),
  openInNewTab: vi.fn<(url: string) => Promise<void>>(async () => {}),
  access: "allowed" as string | undefined,
  off: new Set<string>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: vi.fn<(toast: unknown) => string>() },
}))
vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/difficult-words/tab-state", () => ({
  useDifficultWordsAccess: () => ({ data: mocks.access }),
}))
vi.mock("@/components/user-account-menu/shared", () => ({ openLogIn: mocks.openLogIn }))
vi.mock("@/utils/navigation", () => ({ openInNewTab: mocks.openInNewTab }))
vi.mock("@/hooks/use-feature-on", () => ({ useFeatureOn: (id: string) => !mocks.off.has(id) }))
vi.mock("@/utils/atoms/config", async () => {
  const jotai = await import("jotai")
  const { DEFAULT_CONFIG } = await import("@/utils/constants/config")
  const configAtom = jotai.atom<Config>(structuredClone(DEFAULT_CONFIG))
  const field = <K extends keyof Config>(key: K) => jotai.atom((get) => get(configAtom)[key])
  return {
    configAtom,
    configFieldsAtomMap: {
      difficultWords: field("difficultWords"),
      pageTranslation: field("pageTranslation"),
      sidePanel: field("sidePanel"),
      siteControl: field("siteControl"),
      uiLanguage: field("uiLanguage"),
    },
  }
})
const siteBlocked = vi.hoisted(() => ({ value: false }))
vi.mock("../../../atoms/auto-translate", () => ({ isPageTranslatedAtom: atom(false) }))
vi.mock("../../../atoms/ignore", () => ({ isIgnoreTabAtom: atom(false) }))
vi.mock("../../../atoms/site-control", () => ({
  isCurrentSiteInWhitelistAtom: atom(false),
  isCurrentSiteInBlacklistAtom: atom(() => siteBlocked.value),
}))
// Stubbed: these tests are about the tiles, not the switches in the settings drawer.
vi.mock("../../always-translate", () => ({ AlwaysTranslate: () => null }))
vi.mock("../../node-translation-hotkey-selector", () => ({ default: () => null }))
vi.mock("../../site-control-toggle", () => ({ SiteControlToggle: () => null }))

const SCAN = "difficultWords.name"
const FILES = "options.simpleMode.features.fileTranslation.title"
const PANEL = "options.simpleMode.features.sidePanel.title"
const SETTINGS = "popup.translationSettings.title"

const sidePanelOpen = vi.fn<(options: { windowId: number }) => Promise<void>>(async () => {})

function renderTiles(store = createStore()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <TooltipProvider>
          <PopupTiles />
        </TooltipProvider>
      </Provider>
    </QueryClientProvider>,
  )
}

/** The tiles' names, left to right, and how many columns the row has. */
async function tileRow() {
  const row = (await screen.findByRole("button", { name: SETTINGS })).closest(
    ".grid",
  ) as HTMLElement
  const names = [...row.querySelectorAll("button")].map(
    (button) => button.getAttribute("aria-label") ?? button.textContent,
  )
  const columns = Number(/^repeat\((\d+),/.exec(row.style.gridTemplateColumns)?.[1])
  return { names, columns }
}

beforeEach(() => {
  vi.stubEnv("BROWSER", "chrome")
  vi.spyOn(browser.tabs, "query").mockResolvedValue([{ id: 7 }] as any)
  vi.spyOn(browser.windows, "getCurrent").mockResolvedValue({ id: 3 } as any)
  Object.assign(browser, { sidePanel: { open: sidePanelOpen } })
  vi.spyOn(window, "close").mockImplementation(() => {})
  mocks.sendMessage.mockImplementation(async (type: string) =>
    type === "getDifficultWordsState" ? { enabled: false, count: 0 } : undefined,
  )
})

afterEach(() => {
  mocks.access = "allowed"
  mocks.off = new Set()
  siteBlocked.value = false
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe("popup tiles", () => {
  it("has difficult words, File Translation, the side panel and the settings, a column each", async () => {
    renderTiles()

    expect(await tileRow()).toEqual({
      names: [SCAN, FILES, PANEL, SETTINGS],
      columns: 4,
    })
  })

  it("marks the stroke that moves in each tile's icon, the one drawn in the accent", async () => {
    renderTiles()
    const row = (await screen.findByRole("button", { name: SETTINGS })).closest(".grid")!

    const accentParts = [...row.querySelectorAll("button")].map((button) =>
      [...button.querySelectorAll("g[data-accent]")].map((part) => part.getAttribute("data-part")),
    )
    expect(accentParts).toEqual([
      ["ink"],
      ["shortLine", "middleLine", "bottomLine"],
      ["divider"],
      ["knob0", "knob1", "knob2"],
    ])
  })

  it("takes away what simple mode turns off, and keeps the settings", async () => {
    mocks.off = new Set(["fileTranslation"])
    const { unmount } = renderTiles()
    expect(await tileRow()).toEqual({
      names: [SCAN, PANEL, SETTINGS],
      columns: 3,
    })
    unmount()

    mocks.off = new Set(["fileTranslation", "difficultWords"])
    const store = createStore()
    const { configAtom } = await import("@/utils/atoms/config")
    const config = store.get(configAtom)
    store.set(configAtom, { ...config, sidePanel: { ...config.sidePanel, enabled: false } })
    renderTiles(store)
    expect(await tileRow()).toEqual({ names: [SETTINGS], columns: 1 })
  })

  it.each(["firefox", "safari"])(
    "has the side panel tile in %s, which shows it in the page",
    async (target) => {
      vi.stubEnv("BROWSER", target)
      renderTiles()

      expect((await tileRow()).names).toEqual([SCAN, FILES, PANEL, SETTINGS])
    },
  )

  it("has no side panel tile in a browser that cannot show one, such as Edge for Android", async () => {
    vi.stubGlobal("navigator", {
      userAgent:
        "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 EdgA/158.0.0.0",
    })
    try {
      renderTiles()
      expect((await tileRow()).names).toEqual([SCAN, FILES, SETTINGS])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  describe("difficult words", () => {
    it("starts marking the page", async () => {
      renderTiles()
      const tile = await screen.findByRole("button", { name: SCAN })
      expect(tile).toHaveAttribute("aria-pressed", "false")

      await waitFor(() => expect(tile).not.toHaveAttribute("aria-disabled"))
      fireEvent.click(tile)

      await waitFor(() => {
        expect(mocks.sendMessage).toHaveBeenCalledWith(
          "setDifficultWordsEnabled",
          { enabled: true },
          { tabId: 7, frameId: 0 },
        )
      })
    })

    it("shows the count in its corner while marking, under the same name, and clears", async () => {
      mocks.sendMessage.mockImplementation(async (type: string) =>
        type === "getDifficultWordsState" ? { enabled: true, count: 23 } : undefined,
      )
      renderTiles()

      const tile = await screen.findByRole("button", { name: "difficultWords.clearCount" })
      expect(tile).toHaveAttribute("aria-pressed", "true")
      expect(tile).toHaveTextContent(SCAN)
      expect(tile).toHaveTextContent("23")
      expect((await tileRow()).names[0]).toBe("difficultWords.clearCount")

      fireEvent.click(tile)
      await waitFor(() => {
        expect(mocks.sendMessage).toHaveBeenCalledWith(
          "setDifficultWordsEnabled",
          { enabled: false },
          { tabId: 7, frameId: 0 },
        )
      })
    })

    it("does nothing on a site Read Frog is off on", async () => {
      siteBlocked.value = true
      renderTiles()

      const tile = await screen.findByRole("button", { name: SCAN })
      await waitFor(() => expect(tile).toHaveAttribute("aria-disabled", "true"))
      fireEvent.click(tile)

      expect(mocks.sendMessage).not.toHaveBeenCalledWith(
        "setDifficultWordsEnabled",
        expect.anything(),
        expect.anything(),
      )
    })

    it("sends a signed-out reader to log in", async () => {
      mocks.access = "signedOut"
      renderTiles()

      fireEvent.click(await screen.findByRole("button", { name: SCAN }))

      expect(mocks.openLogIn).toHaveBeenCalledTimes(1)
      expect(mocks.sendMessage).not.toHaveBeenCalledWith(
        "setDifficultWordsEnabled",
        expect.anything(),
        expect.anything(),
      )
    })

    it("is not there for an account it is closed to, unless the page is marked", async () => {
      mocks.access = "denied"
      const { unmount } = renderTiles()
      expect((await tileRow()).names).toEqual([FILES, PANEL, SETTINGS])
      unmount()

      mocks.sendMessage.mockImplementation(async (type: string) =>
        type === "getDifficultWordsState" ? { enabled: true, count: 3 } : undefined,
      )
      renderTiles()
      fireEvent.click(await screen.findByRole("button", { name: "difficultWords.clearCount" }))
      await waitFor(() => {
        expect(mocks.sendMessage).toHaveBeenCalledWith(
          "setDifficultWordsEnabled",
          { enabled: false },
          { tabId: 7, frameId: 0 },
        )
      })
    })
  })

  it("opens the website's File Translation page in the interface's language", async () => {
    const store = createStore()
    const { configAtom } = await import("@/utils/atoms/config")
    store.set(configAtom, { ...store.get(configAtom), uiLanguage: "zh-CN" })
    renderTiles(store)

    fireEvent.click(await screen.findByRole("button", { name: FILES }))

    expect(mocks.openInNewTab).toHaveBeenCalledWith(
      expect.stringMatching(/^https?:\/\/[^/]+\/zh\/file-translation$/),
    )
  })

  it("opens the side panel of its window as the click is handled, then closes the popup", async () => {
    renderTiles()
    await waitFor(() => expect(browser.windows.getCurrent).toHaveBeenCalled())
    const tile = await screen.findByRole("button", { name: PANEL })
    await Promise.resolve()

    fireEvent.click(tile)

    expect(sidePanelOpen).toHaveBeenCalledWith({ windowId: 3 })
    await waitFor(() => expect(window.close).toHaveBeenCalled())
    expect(toastManager.add).not.toHaveBeenCalled()
  })

  it("opens the panel in the tab's page where the browser turns its own down, then closes", async () => {
    sidePanelOpen.mockRejectedValueOnce(new Error("API Unavailable"))
    mocks.sendMessage.mockImplementation(async (type: string) => type === "openInPagePanel")
    renderTiles()
    await waitFor(() => expect(browser.tabs.query).toHaveBeenCalled())
    const tile = await screen.findByRole("button", { name: PANEL })
    await new Promise((resolve) => setTimeout(resolve, 0))

    fireEvent.click(tile)

    expect(sidePanelOpen).toHaveBeenCalledWith({ windowId: 3 })
    await waitFor(() => expect(window.close).toHaveBeenCalled())
    expect(mocks.sendMessage).toHaveBeenCalledWith("openInPagePanel", { tabId: 7 })
    expect(toastManager.add).not.toHaveBeenCalled()
  })

  // Chrome's panel shows nothing in an installed web app's window, and Brave's crashes there.
  it("opens the panel in the page, not the browser's, in an installed web app's window", async () => {
    vi.mocked(browser.windows.getCurrent).mockResolvedValue({ id: 3, type: "app" } as any)
    mocks.sendMessage.mockImplementation(async (type: string) => type === "openInPagePanel")
    renderTiles()
    await waitFor(() => expect(browser.windows.getCurrent).toHaveBeenCalled())
    const tile = await screen.findByRole("button", { name: PANEL })
    await new Promise((resolve) => setTimeout(resolve, 0))

    fireEvent.click(tile)

    await waitFor(() => expect(window.close).toHaveBeenCalled())
    expect(sidePanelOpen).not.toHaveBeenCalled()
    expect(mocks.sendMessage).toHaveBeenCalledWith("openInPagePanel", { tabId: 7 })
  })

  it("stays open and says so where neither panel opens, as on a page the browser keeps extensions out of", async () => {
    sidePanelOpen.mockRejectedValueOnce(new Error("API Unavailable"))
    mocks.sendMessage.mockImplementation(async () => false)
    renderTiles()
    await waitFor(() => expect(browser.tabs.query).toHaveBeenCalled())
    const tile = await screen.findByRole("button", { name: PANEL })
    await new Promise((resolve) => setTimeout(resolve, 0))

    fireEvent.click(tile)

    await waitFor(() =>
      expect(mocks.sendMessage).toHaveBeenCalledWith("openInPagePanel", { tabId: 7 }),
    )
    await waitFor(() =>
      expect(toastManager.add).toHaveBeenCalledWith({
        type: "info",
        title: "options.floatingButton.sidePanelCannotOpen",
      }),
    )
    expect(window.close).not.toHaveBeenCalled()
  })
})
