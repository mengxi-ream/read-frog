// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { FloatingButtonConfig } from "@/types/config/floating-button"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { atom, createStore, Provider } from "jotai"
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { difficultWordsTab } from "@/utils/difficult-words/tab-state"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { formatHotkey, formatHotkeyParts } from "@/utils/os"
import { noteBrowserHasNoSidePanel, noteSidePanelCannotOpenHere } from "@/utils/side-panel"
import FloatingButton from ".."

const toastAddMock = vi.fn<(...args: any[]) => any>()
const toastCloseMock = vi.fn<(...args: any[]) => any>()
const difficultWordsAccessMock = vi.hoisted(() => ({
  data: "denied" as "allowed" | "denied" | "signedOut" | "unknown" | undefined,
}))

vi.mock("#imports", () => ({
  browser: {
    runtime: {
      getURL: (path = "") => `chrome-extension://test-extension${path}`,
      getManifest: () => ({ version: "1.43.3" }),
    },
  },
  i18n: {
    t: (key: string) => key,
  },
}))

vi.mock("@/utils/atoms/config", async () => {
  const { DEFAULT_CONFIG } = await import("@/utils/constants/config")
  const mockConfigAtom = atom<Config>({
    ...DEFAULT_CONFIG,
    sidePanel: { ...DEFAULT_CONFIG.sidePanel, enabled: true },
    floatingButton: {
      enabled: true,
      visible: true,
      position: 0.66,
      side: "right",
      clickAction: "panel",
      disabledFloatingButtonPatterns: [],
      locked: false,
      order: ["sidePanel", "difficultWords", "translate"],
      unpinned: [],
    },
  })
  const floatingButtonAtom = atom(
    (get) => get(mockConfigAtom).floatingButton,
    (get, set, patch: Partial<FloatingButtonConfig>) => {
      const config = get(mockConfigAtom)
      set(mockConfigAtom, { ...config, floatingButton: { ...config.floatingButton, ...patch } })
    },
  )

  return {
    configAtom: mockConfigAtom,
    configFieldsAtomMap: {
      floatingButton: floatingButtonAtom,
      sideContent: atom({ width: 360 }),
      uiLanguage: atom("en"),
      difficultWords: atom({ enabled: true, lookupActionId: "default-dictionary" }),
    },
  }
})

// What the page knows about its tab, kept from leaking into the next test.
const sidePanelHere = { canOpen: true }
vi.mock("@/utils/side-panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/side-panel")>()),
  canSidePanelOpenHere: () => sidePanelHere.canOpen,
  noteBrowserHasNoSidePanel: vi.fn<() => void>(),
  noteSidePanelCannotOpenHere: vi.fn<() => void>(),
}))

vi.mock("@/utils/difficult-words/tab-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/difficult-words/tab-state")>()),
  useDifficultWordsAccess: () => ({ data: difficultWordsAccessMock.data }),
}))

vi.mock("../../../atoms", () => ({
  enablePageTranslationAtom: atom({ enabled: false }),
  isDraggingButtonAtom: atom(false),
  isFloatingButtonHiddenUntilReloadAtom: atom(false),
  isSideOpenAtom: atom(false),
}))

vi.mock("../../../main", () => ({
  shadowWrapper: document.body,
}))

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/i18n/locale-map", () => ({
  resolveUiLocale: (uiLanguage: string) => (uiLanguage === "auto" ? "en" : uiLanguage),
}))

vi.mock("@/components/ui/base-ui/toast", () => ({
  anchoredToastManager: {
    add: (...args: unknown[]) => toastAddMock(...args),
    close: (...args: unknown[]) => toastCloseMock(...args),
  },
}))

beforeAll(() => {
  vi.stubEnv("BROWSER", "chrome")

  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  vi.stubGlobal("ResizeObserver", ResizeObserverMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  difficultWordsAccessMock.data = "denied"
  difficultWordsTab.update({ enabled: false, count: 0 })
  vi.mocked(sendMessage).mockReset()
  toastAddMock.mockReset()
  toastCloseMock.mockReset()
  window.history.replaceState({}, "", "/")
  setViewport(1024, 768)
})

/** What the button asked the background to do; reading the side panel's keys is not an action. */
function actionMessages() {
  return vi.mocked(sendMessage).mock.calls.filter(([type]) => type !== "getSidePanelCommands")
}

/** The test setup's `t` returns the bare key; this spells out the place in the hint. */
function spellOutRestoreHint() {
  const spy = vi
    .spyOn(i18n, "t")
    .mockImplementation((key: string, substitutions?: unknown[]) =>
      key === "hideMenu.restoreHint" && substitutions
        ? `${key}: ${substitutions.join(" | ")}`
        : key,
    )
  onTestFinished(() => spy.mockRestore())
}

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  })
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: height,
  })
}

function renderFloatingButton(
  floatingButtonOverrides: Partial<FloatingButtonConfig> = {},
  options: { sidePanelOn?: boolean; toolkitBetaEnabled?: boolean } = {},
) {
  const store = createStore()
  const currentConfig = store.get(configAtom)
  store.set(configAtom, {
    ...currentConfig,
    ...(options.sidePanelOn !== undefined && {
      sidePanel: { ...currentConfig.sidePanel, enabled: options.sidePanelOn },
    }),
    betaExperience: {
      ...currentConfig.betaExperience,
      ...(options.toolkitBetaEnabled !== undefined && { toolkit: options.toolkitBetaEnabled }),
    },
  })
  void store.set(configFieldsAtomMap.floatingButton, floatingButtonOverrides)

  return {
    store,
    ...render(
      <Provider store={store}>
        <FloatingButton />
      </Provider>,
    ),
  }
}

function getMainButton() {
  return screen.getByTestId("floating-main-button")
}

function getFloatingButtonConfig(store: ReturnType<typeof createStore>) {
  return store.get(configFieldsAtomMap.floatingButton)
}

function mockRect(element: Element, rect: Partial<DOMRect>) {
  const left = rect.left ?? 0
  const top = rect.top ?? 0
  const width = rect.width ?? 0
  const height = rect.height ?? 0
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: rect.right ?? left + width,
    bottom: rect.bottom ?? top + height,
    toJSON: () => {},
  })
}

const TOOLTIP_CONTROL_LABELS = [
  "options.floatingButton.tooltips.togglePageTranslation",
  "options.floatingButton.tooltips.settings",
] as const

async function expectTooltipSide(label: string, side: "left" | "right") {
  const trigger = screen.getByRole("button", { name: label })
  fireEvent.focus(trigger)

  await waitFor(() => {
    const popup = document.querySelector<HTMLElement>('[data-slot="tooltip-content"][data-open]')
    expect(popup).toHaveTextContent(label)
    expect(popup).toHaveAttribute("data-side", side)
    expect(popup).toHaveClass("pointer-events-none")
    expect(popup?.parentElement).toHaveClass("pointer-events-none")
  })

  fireEvent.blur(trigger)
  await waitFor(() => {
    expect(document.querySelector('[data-slot="tooltip-content"][data-open]')).toBeNull()
  })
}

describe("floatingButton controls", () => {
  it("shows the close trigger only after entering the main floating button", () => {
    renderFloatingButton()

    const closeTrigger = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.floatingButtonOptions",
    })
    const mainButton = getMainButton()

    expect(mainButton).toHaveClass("transition-transform")
    expect(mainButton).toHaveClass("duration-300")
    expect(closeTrigger).toHaveClass("-top-1")
    expect(closeTrigger).toHaveClass("left-0")
    expect(closeTrigger).toHaveClass("invisible")
    expect(closeTrigger).toHaveClass("pointer-events-none")
    expect(closeTrigger).toHaveClass("text-neutral-300")
    expect(closeTrigger).toHaveClass("hover:scale-110")
    expect(closeTrigger).toHaveClass("active:scale-90")
    expect(closeTrigger).toHaveClass("hover:text-neutral-500")
    expect(closeTrigger).toHaveClass("active:text-neutral-500")

    fireEvent.mouseEnter(mainButton)

    expect(closeTrigger).toHaveClass("visible")
    expect(closeTrigger).toHaveClass("pointer-events-auto")
    expect(closeTrigger).toHaveClass("-left-6")
  })

  it("renders a lock trigger at the lower-left corner and keeps controls expanded after entering the main button", () => {
    renderFloatingButton()

    const lockTrigger = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.lockPosition",
    })
    const mainButton = getMainButton()
    const floatingButtonContainer = screen.getByTestId("floating-button-container")

    expect(lockTrigger).toHaveClass("left-0")
    expect(lockTrigger).toHaveClass("-bottom-1")
    expect(lockTrigger).toHaveClass("invisible")
    expect(lockTrigger).toHaveClass("pointer-events-none")
    expect(lockTrigger).toHaveClass("text-neutral-300")
    expect(lockTrigger).toHaveClass("hover:scale-110")
    expect(lockTrigger).toHaveClass("active:scale-90")
    expect(lockTrigger).toHaveClass("hover:text-neutral-500")
    expect(lockTrigger).toHaveClass("active:text-neutral-500")
    expect(mainButton).toHaveClass("translate-x-6")

    fireEvent.mouseEnter(mainButton)

    expect(lockTrigger).toHaveClass("visible")
    expect(lockTrigger).toHaveClass("pointer-events-auto")
    expect(lockTrigger).toHaveClass("-left-6")
    expect(mainButton).toHaveClass("translate-x-0")

    fireEvent.click(lockTrigger)

    const unlockTrigger = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.unlockPosition",
    })

    expect(unlockTrigger).toHaveClass("text-neutral-300")
    expect(unlockTrigger).toHaveClass("-left-6")
    expect(mainButton).toHaveClass("translate-x-0")
    expect(mainButton).toHaveClass("opacity-100")
    expect(mainButton).not.toHaveClass("translate-x-6")

    fireEvent.mouseLeave(floatingButtonContainer)

    expect(mainButton).toHaveClass("translate-x-0")
    expect(mainButton).toHaveClass("opacity-60")

    fireEvent.mouseEnter(mainButton)

    expect(mainButton).toHaveClass("opacity-100")
  })

  it("does not show a tooltip for options and keeps its trigger visible while the dropdown is open", () => {
    renderFloatingButton()

    const closeTrigger = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.floatingButtonOptions",
    })
    const mainButton = getMainButton()

    fireEvent.mouseEnter(mainButton)
    fireEvent.focus(closeTrigger)
    expect(document.querySelector('[data-slot="tooltip-content"][data-open]')).toBeNull()
    fireEvent.click(closeTrigger)

    expect(closeTrigger).toHaveClass("visible")
    expect(closeTrigger).toHaveClass("pointer-events-auto")
    expect(document.querySelector('[data-slot="tooltip-content"][data-open]')).toBeNull()
    expect(screen.getByText("options.floatingButton.closeMenu.title")).toBeInTheDocument()
  })

  describe("close menu", () => {
    function chooseHideOption(name: string) {
      fireEvent.mouseEnter(getMainButton())
      fireEvent.click(
        screen.getByRole("button", {
          name: "options.floatingButton.tooltips.floatingButtonOptions",
        }),
      )
      fireEvent.click(screen.getByRole("menuitem", { name }))
    }

    it("names what it hides, offers three scopes, and says where to show it again", () => {
      spellOutRestoreHint()
      renderFloatingButton()
      fireEvent.mouseEnter(getMainButton())
      fireEvent.click(
        screen.getByRole("button", {
          name: "options.floatingButton.tooltips.floatingButtonOptions",
        }),
      )

      expect(screen.getByText("options.floatingButton.closeMenu.title")).toBeInTheDocument()
      expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
        "hideMenu.untilReload",
        "hideMenu.onSite",
        "hideMenu.onAllSites",
      ])
      expect(screen.getByRole("menuitem", { name: "hideMenu.onSite" })).toHaveAttribute(
        "title",
        window.location.hostname,
      )
      // Every choice only hides it, and the button's page undoes each: its switch, its sites.
      expect(screen.getByText(/^hideMenu\.restoreHint/)).toHaveTextContent(
        "hideMenu.restoreHint: popup.options → options.floatingButton.title",
      )
    })

    it("hides the button until reload without changing a setting", () => {
      const { store } = renderFloatingButton()
      const before = getFloatingButtonConfig(store)

      chooseHideOption("hideMenu.untilReload")

      expect(screen.queryByTestId("floating-button-container")).toBeNull()
      expect(getFloatingButtonConfig(store)).toEqual(before)
    })

    it("hides the button on this site with the same pattern the popup stores", () => {
      const { store } = renderFloatingButton({ disabledFloatingButtonPatterns: ["github.com"] })

      chooseHideOption("hideMenu.onSite")

      expect(getFloatingButtonConfig(store).disabledFloatingButtonPatterns).toEqual([
        "github.com",
        `*.${window.location.hostname}`,
      ])
      expect(screen.queryByTestId("floating-button-container")).toBeNull()
    })

    it("hides the button on all sites and leaves the feature on", () => {
      const { store } = renderFloatingButton()

      chooseHideOption("hideMenu.onAllSites")

      expect(getFloatingButtonConfig(store).visible).toBe(false)
      // Only simple mode turns the feature off.
      expect(getFloatingButtonConfig(store).enabled).toBe(true)
      expect(screen.queryByTestId("floating-button-container")).toBeNull()
    })
  })

  it("does not keep the column out after the button hides with its close menu open", () => {
    const { store } = renderFloatingButton()
    fireEvent.mouseEnter(getMainButton())
    fireEvent.click(
      screen.getByRole("button", { name: "options.floatingButton.tooltips.floatingButtonOptions" }),
    )
    expect(screen.getByText("options.floatingButton.closeMenu.title")).toBeInTheDocument()

    act(() => {
      void store.set(configFieldsAtomMap.floatingButton, { visible: false })
    })
    act(() => {
      void store.set(configFieldsAtomMap.floatingButton, { visible: true })
    })

    expect(screen.getByTestId("floating-button-container")).toHaveClass("pointer-events-none")
    expect(getMainButton()).toHaveClass("opacity-60")
  })

  it("does not show a tooltip for the lock control", () => {
    renderFloatingButton()
    fireEvent.mouseEnter(getMainButton())

    const lockTrigger = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.lockPosition",
    })
    fireEvent.focus(lockTrigger)

    expect(document.querySelector('[data-slot="tooltip-content"][data-open]')).toBeNull()
  })

  it.each([
    { floatingSide: "right", tooltipSide: "left" },
    { floatingSide: "left", tooltipSide: "right" },
  ] as const)(
    "opens each directional tooltip on the $tooltipSide when docked to the $floatingSide",
    async ({ floatingSide, tooltipSide }) => {
      renderFloatingButton({ side: floatingSide })
      fireEvent.mouseEnter(getMainButton())
      expect(TOOLTIP_CONTROL_LABELS).toHaveLength(2)

      for (const label of TOOLTIP_CONTROL_LABELS) {
        await expectTooltipSide(label, tooltipSide)
      }
    },
  )

  it("toggles the browser side panel on a normal panel click", () => {
    vi.useFakeTimers()
    renderFloatingButton({ clickAction: "panel" })

    const mainButton = getMainButton()

    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    vi.advanceTimersByTime(349)
    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })

    expect(sendMessage).toHaveBeenCalledWith("toggleSidePanel", undefined)
  })

  // A config brought over from another browser can say "panel".
  it("translates on a panel click in Safari, which has no side panel", () => {
    vi.stubEnv("BROWSER", "safari")
    onTestFinished(() => {
      vi.stubEnv("BROWSER", "chrome")
    })
    vi.useFakeTimers()
    renderFloatingButton({ clickAction: "panel" })

    const mainButton = getMainButton()

    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    vi.advanceTimersByTime(349)
    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })

    expect(sendMessage).toHaveBeenCalledWith(
      "tryToSetEnablePageTranslationOnContentScript",
      expect.objectContaining({ enabled: true }),
    )
    expect(sendMessage).not.toHaveBeenCalledWith("toggleSidePanel", undefined)
  })

  it("translates on a panel click while simple mode has the side panel off", () => {
    vi.useFakeTimers()
    renderFloatingButton({ clickAction: "panel" }, { sidePanelOn: false })

    const mainButton = getMainButton()

    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    vi.advanceTimersByTime(349)
    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })

    expect(sendMessage).toHaveBeenCalledWith(
      "tryToSetEnablePageTranslationOnContentScript",
      expect.objectContaining({ enabled: true }),
    )
    expect(sendMessage).not.toHaveBeenCalledWith("toggleSidePanel", undefined)
  })

  function clickFrog() {
    const mainButton = getMainButton()
    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    return mainButton
  }

  const cannotOpenToast = (anchor: HTMLElement) => ({
    id: "side-panel-cannot-open",
    positionerProps: { anchor, side: "left", sideOffset: 8 },
    type: "info",
    title: "options.floatingButton.sidePanelCannotOpen",
  })

  it.each(["unsupported", "toggle-failed"])(
    "says the panel can't open where it would not (%s), and does nothing else",
    async (reason) => {
      vi.mocked(sendMessage).mockImplementation((async (type: string) =>
        type === "toggleSidePanel" ? { ok: false, reason } : undefined) as any)
      renderFloatingButton({ clickAction: "panel" })

      const mainButton = clickFrog()

      expect(sendMessage).toHaveBeenCalledWith("toggleSidePanel", undefined)
      await waitFor(() => expect(toastAddMock).toHaveBeenCalledWith(cannotOpenToast(mainButton)))
      expect(sendMessage).not.toHaveBeenCalledWith(
        "tryToSetEnablePageTranslationOnContentScript",
        expect.anything(),
      )
      expect(noteSidePanelCannotOpenHere).toHaveBeenCalled()
      // Opera before 135 has no panel API: the page then treats it as a browser without a panel.
      expect(vi.mocked(noteBrowserHasNoSidePanel).mock.calls.length > 0).toBe(
        reason === "unsupported",
      )
    },
  )

  it("says the panel can't open in a popup window, without asking for it", () => {
    sidePanelHere.canOpen = false
    onTestFinished(() => {
      sidePanelHere.canOpen = true
    })
    renderFloatingButton({ clickAction: "panel" })

    const mainButton = clickFrog()

    expect(toastAddMock).toHaveBeenCalledWith(cannotOpenToast(mainButton))
    expect(sendMessage).not.toHaveBeenCalledWith("toggleSidePanel", undefined)
    expect(sendMessage).not.toHaveBeenCalledWith(
      "tryToSetEnablePageTranslationOnContentScript",
      expect.anything(),
    )
  })

  it("leaves the difficult-words button out for an account it is not open to", () => {
    difficultWordsAccessMock.data = "denied"
    renderFloatingButton()

    expect(screen.queryByRole("button", { name: "difficultWords.scanTooltip" })).toBeNull()
  })

  it("puts the difficult-words button above the translate button and switches marking on", () => {
    difficultWordsAccessMock.data = "allowed"
    const setEnabled = vi.spyOn(difficultWordsTab, "setEnabled")
    renderFloatingButton()

    const difficultWordsButton = screen.getByRole("button", { name: "difficultWords.scanTooltip" })
    const translateButton = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.togglePageTranslation",
    })
    expect(
      difficultWordsButton.compareDocumentPosition(translateButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    fireEvent.click(difficultWordsButton)
    expect(setEnabled).toHaveBeenCalledWith(true, "floating_button")
  })

  it("keeps the way to clear the marks whatever the account's access", () => {
    difficultWordsAccessMock.data = "signedOut"
    const setEnabled = vi.spyOn(difficultWordsTab, "setEnabled")
    renderFloatingButton()
    act(() => difficultWordsTab.update({ enabled: true, count: 7 }))

    fireEvent.click(screen.getByRole("button", { name: "difficultWords.clearCount" }))
    expect(setEnabled).toHaveBeenCalledWith(false, "floating_button")
  })

  it("shows a Firefox sidebar help link when the browser requires an extension user action", async () => {
    vi.useFakeTimers()
    vi.mocked(sendMessage).mockResolvedValue({
      ok: false,
      reason: "requires-extension-user-action",
    })
    renderFloatingButton({ clickAction: "panel" })

    const mainButton = getMainButton()

    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    vi.advanceTimersByTime(349)
    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })

    await act(async () => {
      await Promise.resolve()
    })

    expect(toastAddMock).toHaveBeenCalledWith({
      id: "firefox-sidebar-user-action",
      positionerProps: {
        anchor: mainButton,
        side: "left",
        sideOffset: 8,
      },
      type: "info",
      title: expect.anything(),
    })

    const toastContent = toastAddMock.mock.calls[0]?.[0]?.title
    expect(toastContent).toBeDefined()
    render(<>{toastContent}</>)

    expect(screen.getByText("sidePanel.firefoxUserActionHint")).toBeInTheDocument()
    const link = screen.getByRole("link", { name: "sidePanel.firefoxUserActionHelpText" })
    expect(link).toHaveAttribute("href", "sidePanel.firefoxUserActionHelpUrl")
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", "noopener noreferrer")
  })

  it("names the side panel's keys in the Firefox sidebar help", async () => {
    const spy = vi
      .spyOn(i18n, "t")
      .mockImplementation((key: string, substitutions?: unknown[]) =>
        substitutions ? `${key}: ${substitutions.join(" | ")}` : key,
      )
    onTestFinished(() => spy.mockRestore())
    vi.mocked(sendMessage).mockImplementation((async (type: string) =>
      type === "getSidePanelCommands"
        ? [{ name: "open-side-panel", shortcut: "Alt+Shift+S" }]
        : { ok: false, reason: "requires-extension-user-action" }) as any)
    renderFloatingButton({ clickAction: "panel" })
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith("getSidePanelCommands", undefined))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const mainButton = getMainButton()
    const pointer = { pointerId: 1, pointerType: "mouse", button: 0, clientX: 900, clientY: 500 }
    fireEvent.pointerDown(mainButton, pointer)
    fireEvent.pointerUp(mainButton, pointer)
    await waitFor(() => expect(toastAddMock).toHaveBeenCalled())

    render(<>{toastAddMock.mock.calls[0]?.[0]?.title}</>)
    expect(
      screen.getByText(`sidePanel.firefoxUserActionShortcutHint: ${formatHotkey("Alt+Shift+S")}`, {
        exact: false,
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "sidePanel.firefoxUserActionHelpText" }),
    ).toBeInTheDocument()
  })

  it("places Firefox sidebar help to the right of a left-side floating button", async () => {
    vi.useFakeTimers()
    vi.mocked(sendMessage).mockResolvedValue({
      ok: false,
      reason: "requires-extension-user-action",
    })
    renderFloatingButton({ clickAction: "panel", side: "left" })

    const mainButton = getMainButton()

    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 20,
      clientY: 500,
    })
    vi.advanceTimersByTime(349)
    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 20,
      clientY: 500,
    })

    await act(async () => {
      await Promise.resolve()
    })

    expect(toastAddMock).toHaveBeenCalledWith(
      expect.objectContaining({
        positionerProps: {
          anchor: mainButton,
          side: "right",
          sideOffset: 8,
        },
      }),
    )
  })

  it("keeps translate as a normal click action", () => {
    vi.useFakeTimers()
    renderFloatingButton({ clickAction: "translate" })

    const mainButton = getMainButton()

    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    vi.advanceTimersByTime(349)
    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })

    expect(sendMessage).toHaveBeenCalledWith(
      "tryToSetEnablePageTranslationOnContentScript",
      expect.objectContaining({ enabled: true }),
    )
  })

  it("says page translation is off, with a way to its switch, when a click is set to translate the page", () => {
    vi.useFakeTimers()
    const { store } = renderFloatingButton({ clickAction: "translate" })
    const translateLabel = "options.floatingButton.tooltips.togglePageTranslation"
    expect(screen.getByRole("button", { name: translateLabel })).toBeInTheDocument()

    act(() => {
      const config = store.get(configAtom)
      store.set(configAtom, {
        ...config,
        pageTranslation: { ...config.pageTranslation, enabled: false },
      })
    })
    // Its own translate control goes with page translation.
    expect(screen.queryByRole("button", { name: translateLabel })).toBeNull()

    const mainButton = getMainButton()
    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    vi.advanceTimersByTime(349)
    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })

    // Neither translates nor opens the panel instead.
    expect(actionMessages()).toEqual([])
    expect(toastAddMock).toHaveBeenCalledExactlyOnceWith({
      id: "page-translation-off",
      positionerProps: {
        anchor: mainButton,
        side: "left",
        sideOffset: 8,
      },
      type: "info",
      title: "options.floatingButton.pageTranslationOff",
      actionProps: { children: "options.shortcuts.turnOn", onClick: expect.any(Function) },
    })

    toastAddMock.mock.calls[0]?.[0]?.actionProps.onClick()

    expect(toastCloseMock).toHaveBeenCalledExactlyOnceWith("page-translation-off")
    expect(actionMessages()).toEqual([
      ["openOptionsPage", { route: "/advanced/simple-mode?section=simple-mode-pageTranslation" }],
    ])
    // The choice stays saved for when page translation comes back.
    expect(getFloatingButtonConfig(store).clickAction).toBe("translate")
  })

  it("turns the frog into the only visible control after a long press", () => {
    vi.useFakeTimers()
    renderFloatingButton()

    const mainButton = getMainButton()
    // Translate, close, lock and settings; difficult words is not open to this account.
    expect(screen.getAllByRole("button")).toHaveLength(4)

    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    act(() => {
      vi.advanceTimersByTime(350)
    })

    expect(mainButton).toHaveClass("rounded-full")
    expect(screen.queryAllByRole("button")).toHaveLength(0)

    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    expect(actionMessages()).toEqual([])
  })

  it("starts dragging before the long-press delay after enough pointer movement", () => {
    vi.useFakeTimers()
    renderFloatingButton()

    const mainButton = getMainButton()

    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 500,
    })
    fireEvent.pointerMove(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 908,
      clientY: 500,
    })

    expect(mainButton).toHaveClass("rounded-full")
    expect(screen.queryAllByRole("button")).toHaveLength(0)

    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 908,
      clientY: 500,
    })
    expect(actionMessages()).toEqual([])
  })

  it("persists the left side and vertical position after dragging to the left half", () => {
    vi.useFakeTimers()
    setViewport(1000, 1000)
    const { store } = renderFloatingButton({ position: 0.6, side: "right" })

    const mainButton = getMainButton()
    const floatingButtonContainer = screen.getByTestId("floating-button-container")
    mockRect(floatingButtonContainer, { left: 956, top: 600, width: 44, height: 120 })
    mockRect(mainButton, { left: 956, top: 640, width: 44, height: 40 })

    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 978,
      clientY: 660,
    })
    act(() => {
      vi.advanceTimersByTime(350)
    })
    fireEvent.pointerMove(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 120,
      clientY: 520,
    })
    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 120,
      clientY: 520,
    })

    expect(getFloatingButtonConfig(store).side).toBe("left")
    expect(getFloatingButtonConfig(store).position).toBeCloseTo(0.46)
  })

  it("persists the right side and vertical position after dragging to the right half", () => {
    vi.useFakeTimers()
    setViewport(1000, 1000)
    const { store } = renderFloatingButton({ position: 0.6, side: "left" })

    const mainButton = getMainButton()
    const floatingButtonContainer = screen.getByTestId("floating-button-container")
    mockRect(floatingButtonContainer, { left: 0, top: 600, width: 44, height: 120 })
    mockRect(mainButton, { left: 0, top: 640, width: 44, height: 40 })

    fireEvent.pointerDown(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 22,
      clientY: 660,
    })
    act(() => {
      vi.advanceTimersByTime(350)
    })
    fireEvent.pointerMove(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 520,
    })
    fireEvent.pointerUp(mainButton, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 900,
      clientY: 520,
    })

    expect(getFloatingButtonConfig(store).side).toBe("right")
    expect(getFloatingButtonConfig(store).position).toBeCloseTo(0.46)
  })

  it("mirrors the controls when attached to the left edge", () => {
    renderFloatingButton({ side: "left" })

    const closeTrigger = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.floatingButtonOptions",
    })
    const lockTrigger = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.lockPosition",
    })
    const mainButton = getMainButton()
    const hiddenButtons = screen
      .getAllByRole("button")
      .filter((button) => button !== closeTrigger && button !== lockTrigger)

    expect(mainButton).toHaveClass("rounded-r-full")
    expect(mainButton).toHaveClass("-translate-x-6")
    expect(closeTrigger).toHaveClass("right-0")
    expect(lockTrigger).toHaveClass("right-0")
    for (const hiddenButton of hiddenButtons) {
      expect(hiddenButton).toHaveClass("-translate-x-12")
    }

    fireEvent.mouseEnter(mainButton)

    expect(mainButton).toHaveClass("translate-x-0")
    expect(closeTrigger).toHaveClass("-right-6")
    expect(lockTrigger).toHaveClass("-right-6")
    for (const hiddenButton of hiddenButtons) {
      expect(hiddenButton).toHaveClass("translate-x-0")
    }
  })
})

describe("locked floating button", () => {
  it("moves the column up until its bottom is on screen", () => {
    renderFloatingButton({ position: 0.66 })

    // jsdom writes the calc() out as a sum.
    const { transform } = screen.getByTestId("floating-button-container").style
    expect(transform).toMatch(/^translateY\(min\(0px, /)
    expect(transform).toContain("34vh")
    expect(transform).toContain("100%")
  })

  it("keeps the tools out with the frog, dimmed until the pointer comes over them", () => {
    renderFloatingButton({ locked: true })

    const translateButton = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.togglePageTranslation",
    })
    expect(translateButton).toHaveClass("translate-x-0")
    expect(translateButton).toHaveClass("opacity-60")
    expect(screen.getByTestId("floating-button-stack")).toHaveClass("pointer-events-auto")

    fireEvent.mouseEnter(translateButton)

    expect(translateButton).not.toHaveClass("opacity-60")
    expect(getMainButton()).toHaveClass("opacity-100")
  })

  it("fades the gear in only once the pointer is over the column, not at the gear's own place", () => {
    renderFloatingButton({ locked: true })

    const settingsButton = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.settings",
    })
    const container = screen.getByTestId("floating-button-container")
    expect(settingsButton).toHaveClass("translate-x-0")
    expect(settingsButton).toHaveClass("opacity-0")
    expect(container).toHaveClass("pointer-events-none")

    fireEvent.mouseEnter(settingsButton)
    expect(settingsButton).toHaveClass("opacity-0")

    fireEvent.mouseEnter(screen.getByTestId("floating-button-stack"))
    expect(settingsButton).toHaveClass("opacity-100")
    expect(container).toHaveClass("pointer-events-auto")

    fireEvent.mouseLeave(container)
    expect(settingsButton).toHaveClass("opacity-0")
  })

  it("leaves the tools and the gear sliding in from the edge while unlocked", () => {
    renderFloatingButton({ locked: false })

    const translateButton = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.togglePageTranslation",
    })
    const settingsButton = screen.getByRole("button", {
      name: "options.floatingButton.tooltips.settings",
    })
    expect(translateButton).toHaveClass("translate-x-12")
    expect(settingsButton).toHaveClass("translate-x-12")
    expect(settingsButton).not.toHaveClass("opacity-0")
    expect(screen.getByTestId("floating-button-stack")).not.toHaveClass("pointer-events-auto")
  })
})

describe("toolkit", () => {
  const TOOLKIT = "options.floatingButton.toolkit.title"
  const SIDE_PANEL = "options.floatingButton.tooltips.toggleSidePanel"
  const TRANSLATE = "options.floatingButton.tooltips.togglePageTranslation"

  function openToolkit() {
    fireEvent.click(screen.getByRole("button", { name: TOOLKIT }))
    return screen.getByRole("dialog", { name: TOOLKIT })
  }

  function rowOf(panel: HTMLElement, name: string) {
    return within(panel).getByText(name).closest("li")!
  }

  function answerSidePanelCommands(shortcut: string) {
    vi.mocked(sendMessage).mockImplementation(async (type: string) =>
      type === "getSidePanelCommands" ? [{ name: "open-side-panel", shortcut }] : undefined,
    )
  }

  async function openTooltip(name: string) {
    fireEvent.focus(screen.getByRole("button", { name }))
    let popup: HTMLElement | null = null
    await waitFor(() => {
      popup = document.querySelector<HTMLElement>('[data-slot="tooltip-content"][data-open]')
      expect(popup).toHaveTextContent(name)
    })
    return popup!
  }

  function keyCaps(popup: HTMLElement) {
    return [...popup.querySelectorAll('[data-slot="kbd"]')].map((kbd) => kbd.textContent)
  }

  it("shows the side panel's keys after its label", async () => {
    answerSidePanelCommands("Alt+Shift+S")
    renderFloatingButton(
      { clickAction: "translate" },
      { sidePanelOn: true, toolkitBetaEnabled: true },
    )

    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith("getSidePanelCommands", undefined))
    await waitFor(async () =>
      expect(keyCaps(await openTooltip(SIDE_PANEL))).toEqual(formatHotkeyParts("Alt+Shift+S")),
    )
  })

  it("shows the browser's own text for keys it can't read", async () => {
    answerSidePanelCommands("Alt+Umschalttaste+S")
    renderFloatingButton(
      { clickAction: "translate" },
      { sidePanelOn: true, toolkitBetaEnabled: true },
    )

    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith("getSidePanelCommands", undefined))
    await waitFor(async () =>
      expect(keyCaps(await openTooltip(SIDE_PANEL))).toEqual(["Alt+Umschalttaste+S"]),
    )
  })

  it("keeps keys out of the translate button's tooltip", async () => {
    answerSidePanelCommands("Alt+Shift+S")
    renderFloatingButton({ clickAction: "panel" }, { sidePanelOn: true, toolkitBetaEnabled: true })

    const popup = await openTooltip(TRANSLATE)

    expect(keyCaps(popup)).toEqual([])
  })

  it("does not ask for the side panel's keys while simple mode has it off", () => {
    answerSidePanelCommands("Alt+Shift+S")
    renderFloatingButton({ clickAction: "translate" }, { sidePanelOn: false })

    expect(sendMessage).not.toHaveBeenCalledWith("getSidePanelCommands", undefined)
  })

  it("has no toolkit button while its beta is off, and keeps the buttons from before it", () => {
    renderFloatingButton({ clickAction: "translate" }, { toolkitBetaEnabled: false })

    expect(screen.queryByRole("button", { name: TOOLKIT })).toBeNull()
    expect(screen.queryByRole("button", { name: SIDE_PANEL })).toBeNull()
    expect(screen.getByRole("button", { name: TRANSLATE })).toBeInTheDocument()
  })

  it("puts the side panel first and leaves out what a click on the frog already does", () => {
    difficultWordsAccessMock.data = "allowed"
    renderFloatingButton(
      { clickAction: "translate" },
      { sidePanelOn: true, toolkitBetaEnabled: true },
    )

    const sidePanelButton = screen.getByRole("button", { name: SIDE_PANEL })
    const difficultWordsButton = screen.getByRole("button", { name: "difficultWords.scanTooltip" })
    const toolkitButton = screen.getByRole("button", { name: TOOLKIT })
    expect(screen.queryByRole("button", { name: TRANSLATE })).toBeNull()
    expect(
      sidePanelButton.compareDocumentPosition(difficultWordsButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      difficultWordsButton.compareDocumentPosition(toolkitButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    fireEvent.click(sidePanelButton)
    expect(sendMessage).toHaveBeenCalledWith("toggleSidePanel", undefined)
  })

  it("leaves the side panel out where the frog opens it, and shows translate instead", () => {
    renderFloatingButton({ clickAction: "panel" }, { sidePanelOn: true, toolkitBetaEnabled: true })

    expect(screen.queryByRole("button", { name: SIDE_PANEL })).toBeNull()
    expect(screen.getByRole("button", { name: TRANSLATE })).toBeInTheDocument()
  })

  it("runs a tool from its row, and its pin takes the button off the page and back", () => {
    difficultWordsAccessMock.data = "allowed"
    const { store } = renderFloatingButton(
      { clickAction: "panel" },
      { sidePanelOn: true, toolkitBetaEnabled: true },
    )

    let panel = openToolkit()
    fireEvent.click(
      within(rowOf(panel, "options.floatingButton.toolkit.tools.difficultWords")).getByRole(
        "button",
        { name: "options.floatingButton.toolkit.unpin" },
      ),
    )
    expect(getFloatingButtonConfig(store).unpinned).toEqual(["difficultWords"])
    expect(screen.queryByRole("button", { name: "difficultWords.scanTooltip" })).toBeNull()

    fireEvent.click(
      within(rowOf(panel, "options.floatingButton.toolkit.tools.difficultWords")).getByRole(
        "button",
        { name: "options.floatingButton.toolkit.pin" },
      ),
    )
    expect(getFloatingButtonConfig(store).unpinned).toEqual([])
    expect(screen.getByRole("button", { name: "difficultWords.scanTooltip" })).toBeInTheDocument()

    fireEvent.click(within(panel).getByText("options.floatingButton.toolkit.tools.translate"))
    expect(sendMessage).toHaveBeenCalledWith("tryToSetEnablePageTranslationOnContentScript", {
      enabled: true,
    })
    expect(screen.queryByRole("dialog", { name: TOOLKIT })).toBeNull()

    panel = openToolkit()
    expect(rowOf(panel, "options.floatingButton.toolkit.tools.translate")).toBeInTheDocument()
  })

  it("sets what a click on the frog does, and the tools follow", async () => {
    const { store } = renderFloatingButton(
      { clickAction: "translate" },
      { sidePanelOn: true, toolkitBetaEnabled: true },
    )

    const panel = openToolkit()
    fireEvent.click(
      within(panel).getByRole("combobox", {
        name: "options.floatingButton.toolkit.frogClick.title",
      }),
    )
    const option = await screen.findByRole("option", {
      name: "options.floatingButton.toolkit.frogClick.panel",
    })
    fireEvent.pointerDown(option, { pointerType: "mouse" })
    fireEvent.click(option)

    expect(getFloatingButtonConfig(store).clickAction).toBe("panel")
    expect(screen.queryByRole("button", { name: SIDE_PANEL })).toBeNull()
    expect(screen.getByRole("button", { name: TRANSLATE })).toBeInTheDocument()
  })

  it("leaves the frog click out where the frog can only translate", () => {
    renderFloatingButton({}, { sidePanelOn: false, toolkitBetaEnabled: true })

    const panel = openToolkit()
    expect(
      within(panel).queryByRole("combobox", {
        name: "options.floatingButton.toolkit.frogClick.title",
      }),
    ).toBeNull()
  })

  it("closes the panel and folds the column when the Toolkit beta goes off", () => {
    const { store } = renderFloatingButton({ locked: false }, { toolkitBetaEnabled: true })
    const setToolkitBeta = (toolkit: boolean) => {
      const config = store.get(configAtom)
      store.set(configAtom, { ...config, betaExperience: { ...config.betaExperience, toolkit } })
    }
    fireEvent.mouseEnter(getMainButton())
    openToolkit()
    const container = screen.getByTestId("floating-button-container")
    expect(container).toHaveClass("pointer-events-auto")

    act(() => setToolkitBeta(false))
    expect(screen.queryByRole("dialog", { name: TOOLKIT })).toBeNull()
    expect(container).toHaveClass("pointer-events-none")
    expect(getMainButton()).toHaveClass("opacity-60")

    act(() => setToolkitBeta(true))
    expect(screen.queryByRole("dialog", { name: TOOLKIT })).toBeNull()
  })

  it("does not open the panel by itself when the floating button comes back", () => {
    const { store } = renderFloatingButton({}, { toolkitBetaEnabled: true })
    openToolkit()

    act(() => {
      void store.set(configFieldsAtomMap.floatingButton, { visible: false })
    })
    expect(screen.queryByTestId("floating-button-container")).toBeNull()
    act(() => {
      void store.set(configFieldsAtomMap.floatingButton, { visible: true })
    })

    expect(screen.queryByRole("dialog", { name: TOOLKIT })).toBeNull()
    expect(screen.getByTestId("floating-button-container")).toHaveClass("pointer-events-none")
  })

  async function startKeyboardDrag(panel: HTMLElement, name: string) {
    const grip = within(rowOf(panel, name)).getByRole("button", { name: "action.dragToReorder" })
    grip.focus()
    fireEvent.keyDown(grip, { code: "Space", key: " " })
    // dnd-kit starts listening on the document a tick after the drag starts.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    return grip
  }

  /** Whether something took a key the page was pressed with. */
  function isKeyTakenFromPage(code: string, key: string) {
    const event = new KeyboardEvent("keydown", { code, key, bubbles: true, cancelable: true })
    document.body.dispatchEvent(event)
    return event.defaultPrevented
  }

  const DEFAULT_ORDER = ["sidePanel", "difficultWords", "translate"]

  it("cancels a keyboard reorder on Escape and keeps the panel open", async () => {
    difficultWordsAccessMock.data = "allowed"
    const { store } = renderFloatingButton(
      { clickAction: "translate" },
      { sidePanelOn: true, toolkitBetaEnabled: true },
    )
    const panel = openToolkit()
    const grip = await startKeyboardDrag(
      panel,
      "options.floatingButton.toolkit.tools.difficultWords",
    )
    fireEvent.keyDown(grip, { code: "Escape", key: "Escape" })

    expect(screen.getByRole("dialog", { name: TOOLKIT })).toBeInTheDocument()
    expect(isKeyTakenFromPage("ArrowDown", "ArrowDown")).toBe(false)
    expect(getFloatingButtonConfig(store).order).toEqual(DEFAULT_ORDER)

    fireEvent.keyDown(grip, { code: "Escape", key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog", { name: TOOLKIT })).toBeNull())
  })

  it("does not run a tool clicked during a keyboard reorder, and closes once it ends", async () => {
    difficultWordsAccessMock.data = "allowed"
    renderFloatingButton({ clickAction: "panel" }, { sidePanelOn: true, toolkitBetaEnabled: true })
    const panel = openToolkit()
    const grip = await startKeyboardDrag(
      panel,
      "options.floatingButton.toolkit.tools.difficultWords",
    )

    fireEvent.click(within(panel).getByText("options.floatingButton.toolkit.tools.translate"))
    expect(actionMessages()).toEqual([])
    expect(screen.getByRole("dialog", { name: TOOLKIT })).toBeInTheDocument()

    fireEvent.keyDown(grip, { code: "Escape", key: "Escape" })
    fireEvent.click(screen.getByRole("button", { name: TOOLKIT }))
    await waitFor(() => expect(screen.queryByRole("dialog", { name: TOOLKIT })).toBeNull())
  })

  it("still closes and runs tools after a flick of a row's grip", async () => {
    difficultWordsAccessMock.data = "allowed"
    const { store } = renderFloatingButton(
      { clickAction: "panel" },
      { sidePanelOn: true, toolkitBetaEnabled: true },
    )
    const panel = openToolkit()
    const grip = within(
      rowOf(panel, "options.floatingButton.toolkit.tools.difficultWords"),
    ).getByRole("button", { name: "action.dragToReorder" })
    const pointer = { pointerId: 1, pointerType: "mouse", button: 0, isPrimary: true, clientX: 100 }
    fireEvent.pointerDown(grip, { ...pointer, clientY: 100 })
    // The move and the release reach the page before React renders the drag.
    act(() => {
      fireEvent.pointerMove(document, { ...pointer, clientY: 110 })
      fireEvent.pointerUp(document, { ...pointer, clientY: 110 })
    })
    expect(getFloatingButtonConfig(store).order).toEqual(DEFAULT_ORDER)
    // dnd-kit swallows clicks for 50 ms after a drag.
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)))

    fireEvent.click(within(panel).getByText("options.floatingButton.toolkit.tools.translate"))
    expect(sendMessage).toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole("dialog", { name: TOOLKIT })).toBeNull())

    openToolkit()
    fireEvent.click(screen.getByRole("button", { name: TOOLKIT }))
    await waitFor(() => expect(screen.queryByRole("dialog", { name: TOOLKIT })).toBeNull())
  })

  it("ends a keyboard reorder when a drag of the frog takes the panel away", async () => {
    difficultWordsAccessMock.data = "allowed"
    const { store } = renderFloatingButton(
      { clickAction: "translate", side: "right", position: 0.5 },
      { sidePanelOn: true, toolkitBetaEnabled: true },
    )
    const panel = openToolkit()
    await startKeyboardDrag(panel, "options.floatingButton.toolkit.tools.difficultWords")

    const frog = getMainButton()
    const pointer = { pointerId: 1, pointerType: "mouse", button: 0, clientY: 400 }
    fireEvent.pointerDown(frog, { ...pointer, clientX: 1000 })
    fireEvent.pointerMove(frog, { ...pointer, clientX: 300 })
    expect(screen.queryByRole("dialog", { name: TOOLKIT })).toBeNull()

    expect(isKeyTakenFromPage("ArrowDown", "ArrowDown")).toBe(false)
    expect(isKeyTakenFromPage("Space", " ")).toBe(false)
    fireEvent.pointerUp(frog, { ...pointer, clientX: 300 })
    expect(getFloatingButtonConfig(store)).toMatchObject({ side: "left", order: DEFAULT_ORDER })

    openToolkit()
    fireEvent.click(screen.getByRole("button", { name: TOOLKIT }))
    await waitFor(() => expect(screen.queryByRole("dialog", { name: TOOLKIT })).toBeNull())
  })

  it("spells out the lock and switches it", () => {
    const { store } = renderFloatingButton({ locked: false }, { toolkitBetaEnabled: true })

    const panel = openToolkit()
    const lockSwitch = within(panel).getByRole("switch")
    expect(
      within(panel).getByText("options.floatingButton.toolkit.keepOnScreen.title"),
    ).toBeInTheDocument()
    expect(lockSwitch).not.toBeChecked()

    fireEvent.click(lockSwitch)
    expect(getFloatingButtonConfig(store).locked).toBe(true)
  })
})
