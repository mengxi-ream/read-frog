// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { SidePanelToggleResult } from "@/utils/message"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { atom, createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { browser } from "#imports"
import { toastManager } from "@/components/ui/base-ui/toast"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { PopupTiles } from ".."
import { mangaTabAtom } from "../../../atoms/manga"
import { setPopupHost } from "../../../host"
import { toolbarPopupHost } from "../../../host/toolbar"

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(...args: any[]) => Promise<unknown>>(),
  openLogIn: vi.fn<() => void>(),
  openInNewTab: vi.fn<(url: string) => Promise<void>>(async () => {}),
  signedIn: true,
  featuresOn: true,
}))

vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: vi.fn<(toast: unknown) => string>() },
}))
vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/difficult-words/tab-state", () => ({
  useDifficultWordsSignedIn: () => ({ data: mocks.signedIn }),
}))
vi.mock("@/components/user-account-menu/shared", () => ({ openLogIn: mocks.openLogIn }))
vi.mock("@/utils/navigation", () => ({ openInNewTab: mocks.openInNewTab }))
vi.mock("@/hooks/use-feature-on", () => ({ useFeatureOn: () => mocks.featuresOn }))
vi.mock("@/utils/atoms/config", async () => {
  const jotai = await import("jotai")
  const defaults = (await import("@/utils/constants/config")).DEFAULT_CONFIG
  const config = jotai.atom<Config>(structuredClone(defaults))
  const field = <K extends keyof Config>(key: K) => jotai.atom((get) => get(config)[key])
  return {
    configAtom: config,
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

const MANGA = "manga.button.translate"
const SCAN = "difficultWords.name"
const FILES = "options.simpleMode.features.fileTranslation.title"
const PANEL = "options.simpleMode.features.sidePanel.title"
const SETTINGS = "popup.translationSettings.title"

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
  vi.spyOn(window, "close").mockImplementation(() => {})
  mocks.sendMessage.mockImplementation(async (type: string) =>
    type === "getDifficultWordsState" ? { enabled: false, count: 0 } : undefined,
  )
})

afterEach(() => {
  mocks.signedIn = true
  mocks.featuresOn = true
  siteBlocked.value = false
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe("popup tiles", () => {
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

  describe("on a manga page", () => {
    function renderOnMangaPage() {
      const store = createStore()
      store.set(mangaTabAtom, {
        available: true,
        enabled: false,
        startsByItself: false,
        adapted: false,
      })
      renderTiles(store)
      return store
    }

    it("has manga translation in the place of difficult words, also while those are marked", async () => {
      mocks.sendMessage.mockImplementation(async (type: string) =>
        type === "getDifficultWordsState" ? { enabled: true, count: 3 } : undefined,
      )
      renderOnMangaPage()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(await tileRow()).toEqual({ names: [MANGA, FILES, PANEL, SETTINGS], columns: 4 })
    })

    it("keeps manga translation when difficult words are off, as in simple mode", async () => {
      mocks.featuresOn = false
      renderOnMangaPage()
      expect((await tileRow()).names).toEqual([MANGA, PANEL, SETTINGS])
    })

    // Simple mode's drawer is in the popup too: the page isn't asked again.
    it("follows its switch while the popup is open, with this site's switch", async () => {
      const store = renderOnMangaPage()
      const switchManga = (enabled: boolean) =>
        act(() =>
          store.set(configAtom, { ...DEFAULT_CONFIG, manga: { ...DEFAULT_CONFIG.manga, enabled } }),
        )
      fireEvent.click(await screen.findByRole("button", { name: SETTINGS }))
      expect(await screen.findByText("popup.alwaysTranslateManga")).toBeInTheDocument()

      switchManga(false)
      expect(screen.queryByText("popup.alwaysTranslateManga")).toBeNull()
      expect(screen.queryByText(MANGA)).toBeNull()
      expect(screen.getByText(SCAN)).toBeInTheDocument()

      switchManga(true)
      expect(screen.getByText("popup.alwaysTranslateManga")).toBeInTheDocument()
      expect(screen.getByText(MANGA)).toBeInTheDocument()
      expect(screen.queryByText(SCAN)).toBeNull()
    })
  })

  // On the gear, the next Space would open the popup again instead of reading on.
  it.each([
    ["the page the keyboard after a click", { detail: 1 }, { returnFocus: false }],
    ["the focus back after Enter or Space", { detail: 0 }, { returnFocus: true }],
  ])("gives %s on the manga tile", async (_, click, closedWith) => {
    const close = vi.fn<(options?: { returnFocus: boolean }) => void>()
    setPopupHost({ ...toolbarPopupHost, kind: "page", close })
    onTestFinished(() => setPopupHost(toolbarPopupHost))
    mocks.sendMessage.mockImplementation(async (type: string) =>
      type === "setMangaEnabled" ? { available: true, enabled: true, adapted: false } : undefined,
    )
    const store = createStore()
    store.set(mangaTabAtom, {
      available: true,
      enabled: false,
      startsByItself: false,
      adapted: false,
    })
    renderTiles(store)

    fireEvent.click(await screen.findByRole("button", { name: MANGA }), click)
    await waitFor(() => expect(close).toHaveBeenCalledExactlyOnceWith(closedWith))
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
      mocks.signedIn = false
      renderTiles()

      fireEvent.click(await screen.findByRole("button", { name: SCAN }))

      expect(mocks.openLogIn).toHaveBeenCalledTimes(1)
      expect(mocks.sendMessage).not.toHaveBeenCalledWith(
        "setDifficultWordsEnabled",
        expect.anything(),
        expect.anything(),
      )
    })

    it("still clears a marked page once the reader is signed out", async () => {
      mocks.signedIn = false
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

  describe("side panel", () => {
    /** Clicks the tile once the popup has read its window and tab. */
    async function clickTile() {
      renderTiles()
      const tile = await screen.findByRole("button", { name: PANEL })
      await new Promise((resolve) => setTimeout(resolve, 0))
      fireEvent.click(tile)
    }

    function answerToggle(result: SidePanelToggleResult) {
      mocks.sendMessage.mockImplementation(async (type: string) =>
        type === "toggleSidePanel" ? result : undefined,
      )
    }

    it.each(["opened", "closed"] as const)(
      "asks for the toggle as the click is handled, and closes the popup once the panel has %s",
      async (action) => {
        answerToggle({ ok: true, action })
        await clickTile()

        // Not awaited: Chrome opens its panel only while the click is being handled.
        expect(mocks.sendMessage).toHaveBeenCalledWith("toggleSidePanel", {
          tab: { id: 7, windowId: 3 },
        })
        await waitFor(() => expect(window.close).toHaveBeenCalled())
        expect(toastManager.add).not.toHaveBeenCalled()
      },
    )

    // Chrome's panel shows nothing in an installed web app's window, and Brave's crashes there.
    it("asks for the panel in the page, naming no window, in an installed web app's window", async () => {
      vi.mocked(browser.windows.getCurrent).mockResolvedValue({ id: 3, type: "app" } as any)
      answerToggle({ ok: true, action: "opened" })
      await clickTile()

      expect(mocks.sendMessage).toHaveBeenCalledWith("toggleSidePanel", {
        tab: { id: 7, windowId: undefined },
      })
      await waitFor(() => expect(window.close).toHaveBeenCalled())
    })

    it("stays open and says so where no panel shows, as on a page the browser keeps extensions out of", async () => {
      answerToggle({ ok: false, reason: "toggle-failed" })
      await clickTile()

      await waitFor(() =>
        expect(toastManager.add).toHaveBeenCalledWith({
          type: "info",
          title: "options.floatingButton.sidePanelCannotOpen",
        }),
      )
      expect(window.close).not.toHaveBeenCalled()
    })
  })
})
