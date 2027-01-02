// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { FloatingButtonConfig } from "@/types/config/floating-button"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { atom, createStore, Provider } from "jotai"
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { getPhoneStart, writePhoneVisibility } from "@/utils/control-visibility"
import { difficultWordsTab } from "@/utils/difficult-words/tab-state"
import { sendMessage } from "@/utils/message"
import { markPagePanelOpen } from "@/utils/page-panels"
import FloatingButton from ".."

const toastAddMock = vi.fn<(...args: any[]) => any>()
const toastCloseMock = vi.fn<(...args: any[]) => any>()
const signedInMock = vi.hoisted(() => ({ data: false }))
const mangaMock = vi.hoisted(() => ({
  available: false,
  enabled: false,
  starting: false,
  hint: false,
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
  storage: {
    getItem: async () => null,
    setItem: async () => {},
    watch: () => () => {},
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

vi.mock("@/utils/difficult-words/tab-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/difficult-words/tab-state")>()),
  useDifficultWordsSignedIn: () => ({ data: signedInMock.data }),
}))

vi.mock("../../../manga/ui/use-manga", () => ({
  useMangaSnapshot: () => mangaMock,
  useMangaSwitch: (name: keyof typeof mangaMock) => mangaMock[name],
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

/** The popup page's frames as they're made, and the ports the gear talks to each through. */
const popupFrameParts = vi.hoisted(() => ({
  frames: [] as HTMLIFrameElement[],
  ports: [] as MessagePort[],
}))

vi.mock("../../../extension-frame", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../extension-frame")>()
  return {
    ...actual,
    createExtensionFrame: (options: Parameters<typeof actual.createExtensionFrame>[0]) => {
      const made = actual.createExtensionFrame(options)
      popupFrameParts.frames.push(made.frame)
      return made
    },
    // jsdom loads no extension page in the frame: the test is the page.
    greetExtensionFrame: () => {
      const channel = new MessageChannel()
      popupFrameParts.ports.push(channel.port2)
      return channel.port1
    },
  }
})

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

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  vi.stubEnv("BROWSER", "chrome")
  vi.stubGlobal("ResizeObserver", ResizeObserverMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  signedInMock.data = false
  mangaMock.available = false
  difficultWordsTab.update({ enabled: false, count: 0 })
  vi.mocked(sendMessage).mockReset()
  for (const port of popupFrameParts.ports) port.close()
  popupFrameParts.frames.length = 0
  popupFrameParts.ports.length = 0
  toastAddMock.mockReset()
  toastCloseMock.mockReset()
  window.history.replaceState({}, "", "/")
  setViewport(1024, 768)
})

/** What the button asked the background to do. */
function actionMessages() {
  return vi.mocked(sendMessage).mock.calls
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
  options: { sidePanelOn?: boolean } = {},
) {
  const store = createStore()
  const currentConfig = store.get(configAtom)
  store.set(configAtom, {
    ...currentConfig,
    sidePanel: {
      ...currentConfig.sidePanel,
      ...(options.sidePanelOn !== undefined && { enabled: options.sidePanelOn }),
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

describe("floatingButton controls", () => {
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

  it.each(["toggle-failed", "missing-tab"])(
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
    },
  )

  it("leaves the difficult-words button out for a signed-out reader", () => {
    signedInMock.data = false
    renderFloatingButton()

    expect(screen.queryByRole("button", { name: "difficultWords.scanTooltip" })).toBeNull()
  })

  it("keeps the way to clear the marks once the reader is signed out", () => {
    signedInMock.data = false
    const setEnabled = vi.spyOn(difficultWordsTab, "setEnabled")
    renderFloatingButton()
    act(() => difficultWordsTab.update({ enabled: true, count: 7 }))

    fireEvent.click(screen.getByRole("button", { name: "difficultWords.clearCount" }))
    expect(setEnabled).toHaveBeenCalledWith(false, "floating_button")
  })

  it("says page translation is off, with a way to its switch, when a click is set to translate the page", () => {
    vi.useFakeTimers()
    const { store } = renderFloatingButton({ clickAction: "translate" })

    act(() => {
      const config = store.get(configAtom)
      store.set(configAtom, {
        ...config,
        pageTranslation: { ...config.pageTranslation, enabled: false },
      })
    })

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
    // Translate, the toolkit, close, lock and settings; difficult words needs a signed-in
    // reader.
    expect(screen.getAllByRole("button")).toHaveLength(5)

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
})

describe("on a phone", () => {
  let underFinger: Element | null = null

  beforeEach(() => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
    })
    document.elementFromPoint = () => underFinger
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.stubGlobal("ResizeObserver", ResizeObserverMock)
  })

  async function renderOnPhone({
    locked = false,
    ...overrides
  }: Partial<FloatingButtonConfig> = {}) {
    const start = getPhoneStart(createStore().get(configAtom))
    await writePhoneVisibility({ ...start, floatingButtonLocked: locked })
    const rendered = renderFloatingButton(overrides)
    // Not there until the phone has said what it hides (utils/control-visibility.ts).
    await act(async () => {})
    const frog = getMainButton()
    underFinger = frog
    return { ...rendered, frog }
  }

  function touch(
    frog: HTMLElement,
    type: "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel",
    clientX = 990,
    clientY = 500,
  ) {
    fireEvent[type](frog, { pointerId: 1, pointerType: "touch", button: 0, clientX, clientY })
  }

  function tap(frog: HTMLElement) {
    touch(frog, "pointerDown")
    touch(frog, "pointerUp")
    // The mouse events a browser sends after a tap.
    fireEvent.mouseEnter(screen.getByTestId("floating-button-stack"))
  }

  // A config brought over from another device can say "panel", which a phone has none of.
  it("comes out at the first tap and translates at the second", async () => {
    const { frog } = await renderOnPhone({ clickAction: "panel" })

    tap(frog)
    expect(actionMessages()).toEqual([])
    tap(frog)

    expect(actionMessages()).toEqual([
      ["tryToSetEnablePageTranslationOnContentScript", expect.objectContaining({ enabled: true })],
    ])
  })

  // All that Edge has of one after a zoom: see `createFingersDown`.
  it("takes a tap that has no pointer events, and one that has them only once", async () => {
    const { frog } = await renderOnPhone({ clickAction: "translate", locked: true })
    const changedTouches = [{ clientX: 990, clientY: 500 }]

    fireEvent.touchStart(frog, { changedTouches })
    fireEvent.click(frog)
    expect(actionMessages()).toHaveLength(1)

    touch(frog, "pointerDown")
    fireEvent.touchStart(frog, { changedTouches })
    touch(frog, "pointerUp")
    fireEvent.click(frog)
    expect(actionMessages()).toHaveLength(2)
  })

  it("comes out with its tools at the first tap on a manga page too, whose tab is out already", async () => {
    mangaMock.available = true
    const { frog } = await renderOnPhone({ clickAction: "translate" })

    tap(frog)
    expect(actionMessages()).toEqual([])
    tap(frog)
    expect(actionMessages()).toHaveLength(1)
  })

  it("goes back in once it is left alone, or as something else is tapped", async () => {
    vi.useFakeTimers()
    const { frog } = await renderOnPhone()

    tap(frog)
    act(() => {
      vi.advanceTimersByTime(4000)
    })
    tap(frog)
    fireEvent.pointerDown(document.body)
    tap(frog)

    expect(actionMessages()).toEqual([])
  })

  it("comes out for a tablet's mouse as it does on a computer, and stays under it", async () => {
    vi.useFakeTimers()
    const { frog } = await renderOnPhone({ clickAction: "translate" })
    const mouse = { pointerId: 1, pointerType: "mouse", button: 0, clientX: 990, clientY: 500 }

    fireEvent.pointerEnter(screen.getByTestId("floating-button-stack"), mouse)
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    fireEvent.pointerDown(frog, mouse)
    fireEvent.pointerUp(frog, mouse)
    expect(actionMessages()).toHaveLength(1)

    fireEvent.mouseLeave(screen.getByTestId("floating-button-container"))
    tap(frog)
    expect(actionMessages()).toHaveLength(1)

    // The mouse goes back to where it was as the finger lifts.
    fireEvent.mouseLeave(screen.getByTestId("floating-button-container"))
    tap(frog)
    expect(actionMessages()).toHaveLength(2)
  })

  it("stays where it was when the system takes the finger over in a drag", async () => {
    const { frog, store } = await renderOnPhone({ position: 0.6, locked: true })

    touch(frog, "pointerDown")
    touch(frog, "pointerMove", 100, 300)
    touch(frog, "pointerCancel", 100, 300)

    expect(getFloatingButtonConfig(store)).toMatchObject({ position: 0.6, side: "right" })
    expect(actionMessages()).toEqual([])
  })

  it("leaves a finger beside it, which Firefox gives it, to the page's text", async () => {
    const { frog, store } = await renderOnPhone({ position: 0.6 })
    underFinger = document.body

    tap(frog)
    tap(frog)
    expect(actionMessages()).toEqual([])

    touch(frog, "pointerDown")
    // Prevented, no text is selected.
    expect(fireEvent.contextMenu(frog)).toBe(true)
    touch(frog, "pointerMove", 100, 300)
    touch(frog, "pointerUp", 100, 300)
    expect(getFloatingButtonConfig(store)).toMatchObject({ position: 0.6, side: "right" })

    underFinger = frog
    touch(frog, "pointerDown")
    expect(fireEvent.contextMenu(frog)).toBe(false)
  })

  it("makes way for the keyboard, but not for a focused text box without one", async () => {
    const viewport = Object.assign(new EventTarget(), { height: 730, scale: 1 })
    vi.stubGlobal("visualViewport", viewport)
    vi.stubGlobal("screen", { height: 915 })
    const textBox = document.createElement("textarea")
    document.body.append(textBox)
    onTestFinished(() => textBox.remove())
    await renderOnPhone()

    act(() => textBox.focus())
    expect(screen.queryByTestId("floating-main-button")).not.toBeNull()

    act(() => {
      viewport.height = 430
      viewport.dispatchEvent(new Event("resize"))
    })
    expect(screen.queryByTestId("floating-main-button")).toBeNull()

    act(() => textBox.blur())
    expect(screen.queryByTestId("floating-main-button")).not.toBeNull()
  })

  it("ends a drag as it makes way, and hears no more of the finger", async () => {
    const { frog } = await renderOnPhone()
    touch(frog, "pointerDown")
    touch(frog, "pointerMove", 100, 300)
    expect(document.body.style.userSelect).toBe("none")

    act(() => onTestFinished(markPagePanelOpen("selectionWindow")))
    expect(document.body.style.userSelect).toBe("")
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
})

describe("toolkit", () => {
  const TOOLKIT = "options.floatingButton.toolkit.title"

  function openToolkit() {
    fireEvent.click(screen.getByRole("button", { name: TOOLKIT }))
    return screen.getByRole("dialog", { name: TOOLKIT })
  }

  function rowOf(panel: HTMLElement, name: string) {
    return within(panel).getByText(name).closest("li")!
  }

  it("does not open the panel by itself when the floating button comes back", () => {
    const { store } = renderFloatingButton()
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
    signedInMock.data = true
    const { store } = renderFloatingButton({ clickAction: "translate" }, { sidePanelOn: true })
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
    signedInMock.data = true
    renderFloatingButton({ clickAction: "panel" }, { sidePanelOn: true })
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
    signedInMock.data = true
    const { store } = renderFloatingButton({ clickAction: "panel" }, { sidePanelOn: true })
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
    signedInMock.data = true
    const { store } = renderFloatingButton(
      { clickAction: "translate", side: "right", position: 0.5 },
      { sidePanelOn: true },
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
})

describe("on a manga page", () => {
  const TOOLS = "options.floatingButton.toolkit.tools"

  it("leaves the tools for text to the Toolkit, but for one that is on, to be switched off", () => {
    mangaMock.available = true
    signedInMock.data = true
    renderFloatingButton({ clickAction: "panel" }, { sidePanelOn: true })
    const scan = () => screen.queryByRole("button", { name: "difficultWords.scanTooltip" })
    const clear = () => screen.queryByRole("button", { name: "difficultWords.clearCount" })
    const translate = "options.floatingButton.tooltips.togglePageTranslation"
    expect(scan()).toBeNull()
    expect(screen.queryByRole("button", { name: translate })).toBeNull()

    act(() => difficultWordsTab.update({ enabled: true, count: 7 }))
    expect(clear()).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "options.floatingButton.toolkit.title" }))
    fireEvent.click(screen.getByText(`${TOOLS}.translate`))
    expect(actionMessages()).toEqual([
      [
        "tryToSetEnablePageTranslationOnContentScript",
        {
          enabled: true,
          analyticsContext: expect.objectContaining({
            feature: "page_translation",
            surface: "floating_button",
          }),
        },
      ],
    ])
  })

  // Another element in its place would never hear the end of a drag that began on the first.
  it("keeps the frog's element as it is dragged out of the tab it shares, and back", () => {
    mangaMock.available = true
    renderFloatingButton()
    const frog = getMainButton()
    const pointer = { pointerId: 1, pointerType: "mouse", button: 0, clientY: 400 }
    fireEvent.pointerDown(frog, { ...pointer, clientX: 1000 })
    fireEvent.pointerMove(frog, { ...pointer, clientX: 300 })
    expect(screen.queryByTestId("manga-button")).toBeNull()
    expect(getMainButton()).toBe(frog)

    fireEvent.pointerUp(frog, { ...pointer, clientX: 300 })
    expect(screen.getByTestId("manga-button")).toBeInTheDocument()
    expect(getMainButton()).toBe(frog)
  })
})

describe("the gear's popup", () => {
  const SETTINGS = "options.floatingButton.tooltips.settings"

  const gear = () => screen.getByRole("button", { name: SETTINGS })
  const popupFrames = () => document.querySelectorAll("read-frog-popup")

  function answerTokens(...tokens: string[]) {
    vi.mocked(sendMessage).mockImplementation(async (type: string) =>
      type === "openInPagePopup" ? tokens.shift() : undefined,
    )
  }

  // The popup asks the server for the account and the usage as it loads: it may load only while
  // it is open, never as the page loads or the pointer comes over the column.
  it("makes the popup's frame only once the gear is clicked, and takes it off as the popup closes", async () => {
    answerTokens("first", "second")
    renderFloatingButton({ locked: true })
    fireEvent.mouseEnter(screen.getByTestId("floating-button-stack"))
    expect(popupFrames()).toHaveLength(0)
    expect(actionMessages()).toEqual([])

    fireEvent.click(gear())
    await waitFor(() => expect(popupFrames()).toHaveLength(1))
    fireEvent.click(gear())
    await waitFor(() => expect(popupFrames()).toHaveLength(0))
    expect(actionMessages()).toContainEqual(["inPagePopupClosed", { token: "first" }])

    fireEvent.click(gear())
    await waitFor(() => expect(popupFrames()).toHaveLength(1))
    expect(actionMessages().filter(([type]) => type === "openInPagePopup")).toHaveLength(2)
    fireEvent.click(gear())
    await waitFor(() => expect(popupFrames()).toHaveLength(0))
    expect(actionMessages()).toContainEqual(["inPagePopupClosed", { token: "second" }])
  })

  // A double click on the gear while the background wakes: the frame would load, and the popup
  // ask the server, for a popover on its way out.
  it("lets go of a token that comes after the popup closed or while it fades out, and makes no frame for it", async () => {
    const answers: Array<(token: string) => void> = []
    vi.mocked(sendMessage).mockImplementation((type: string) =>
      type === "openInPagePopup"
        ? new Promise<string>((resolve) => answers.push(resolve))
        : Promise.resolve(undefined),
    )
    renderFloatingButton()
    fireEvent.click(gear())
    fireEvent.click(gear())
    await waitFor(() => expect(screen.queryByRole("dialog", { name: SETTINGS })).toBeNull())

    await act(async () => answers[0]!("late"))
    expect(popupFrames()).toHaveLength(0)
    expect(actionMessages()).toContainEqual(["inPagePopupClosed", { token: "late" }])

    // The closing animation still running as the answer comes.
    const closing = { finished: new Promise(() => {}) } as unknown as Animation
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      value: () => [closing],
    })
    onTestFinished(() => {
      delete (Element.prototype as { getAnimations?: unknown }).getAnimations
    })
    fireEvent.click(gear())
    fireEvent.click(gear())
    await act(async () => answers[1]!("while-fading"))
    expect(screen.getByRole("dialog", { hidden: true, name: SETTINGS })).not.toBeNull()
    expect(popupFrames()).toHaveLength(0)
    expect(actionMessages()).toContainEqual(["inPagePopupClosed", { token: "while-fading" }])
  })

  // The popover's closing animation waits for the tab to come back, and the frame would ask the
  // server again then.
  it("takes the frame off at once when the tab goes to the background", async () => {
    answerTokens("only")
    renderFloatingButton()
    fireEvent.click(gear())
    await waitFor(() => expect(popupFrames()).toHaveLength(1))

    // A background tab runs no animations: the popover's closing one never ends there.
    const closing = { finished: new Promise(() => {}) } as unknown as Animation
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      value: () => [closing],
    })
    onTestFinished(() => {
      delete (Element.prototype as { getAnimations?: unknown }).getAnimations
    })
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(popupFrames()).toHaveLength(0)
    expect(actionMessages()).toContainEqual(["inPagePopupClosed", { token: "only" }])
  })

  it("makes a new frame when the popup opens again before it has faded out", async () => {
    answerTokens("first", "second")
    // The closing animation still running as the gear is clicked again.
    const closing = { finished: new Promise(() => {}) } as unknown as Animation
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      value: () => [closing],
    })
    onTestFinished(() => {
      delete (Element.prototype as { getAnimations?: unknown }).getAnimations
    })
    const { unmount } = renderFloatingButton()
    fireEvent.click(gear())
    await waitFor(() => expect(popupFrames()).toHaveLength(1))
    fireEvent.click(gear())
    fireEvent.click(gear())

    await waitFor(() =>
      expect(actionMessages().filter(([type]) => type === "openInPagePopup")).toHaveLength(2),
    )
    expect(actionMessages()).toContainEqual(["inPagePopupClosed", { token: "first" }])
    await waitFor(() => expect(popupFrameParts.frames).toHaveLength(2))
    expect(popupFrames()).toHaveLength(1)
    unmount()
    expect(actionMessages()).toContainEqual(["inPagePopupClosed", { token: "second" }])
  })

  it("gives the focus back to the gear as the popup closes, but not after a click that leaves it to the page", async () => {
    answerTokens("first", "second", "third")
    renderFloatingButton()
    const closeWith = async (opening: number, message: object) => {
      act(() => gear().focus())
      fireEvent.click(gear())
      await waitFor(() => expect(popupFrameParts.frames).toHaveLength(opening))
      act(() => {
        popupFrameParts.frames[opening - 1]!.dispatchEvent(new Event("load"))
      })
      // As the frame has it while the reader is in the popup.
      act(() => gear().blur())
      popupFrameParts.ports[opening - 1]!.postMessage(message)
      await waitFor(() => expect(screen.queryByRole("dialog", { name: SETTINGS })).toBeNull())
      await act(async () => {})
    }

    await closeWith(1, { type: "close", returnFocus: false })
    expect(gear()).not.toHaveFocus()
    await closeWith(2, { type: "close" })
    expect(gear()).toHaveFocus()
    await closeWith(3, { type: "close", returnFocus: true })
    expect(gear()).toHaveFocus()
  })

  it("opens the options page instead on a page its server sandboxes, where the popup can't show", () => {
    answerTokens("unused")
    Object.defineProperty(window, "origin", { configurable: true, value: "null" })
    onTestFinished(() => {
      delete (window as { origin?: unknown }).origin
    })
    renderFloatingButton()
    fireEvent.click(gear())

    expect(screen.queryByRole("dialog", { name: SETTINGS })).toBeNull()
    expect(actionMessages()).toEqual([["openOptionsPage", undefined]])
  })

  describe("while the popup has 5 seconds to show", () => {
    async function openWithTimers() {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      answerTokens("only")
      const { unmount } = renderFloatingButton()
      fireEvent.click(gear())
      await act(async () => {})
      expect(popupFrames()).toHaveLength(1)
      act(() => {
        popupFrameParts.frames[0]!.dispatchEvent(new Event("load"))
      })
      return unmount
    }

    it("opens the options page instead when the popup doesn't show", async () => {
      await openWithTimers()
      act(() => {
        vi.advanceTimersByTime(4999)
      })
      expect(popupFrames()).toHaveLength(1)
      act(() => {
        vi.advanceTimersByTime(1)
      })

      expect(popupFrames()).toHaveLength(0)
      expect(actionMessages()).toContainEqual(["inPagePopupClosed", { token: "only" }])
      expect(actionMessages()).toContainEqual(["openOptionsPage", undefined])
    })

    it("keeps a popup that said how tall it is", async () => {
      const unmount = await openWithTimers()
      popupFrameParts.ports[0]!.postMessage({ type: "size", height: 397 })
      await vi.waitFor(() =>
        expect(screen.getByRole("dialog", { name: SETTINGS }).className).not.toContain("opacity-0"),
      )
      act(() => {
        vi.advanceTimersByTime(10_000)
      })

      expect(popupFrames()).toHaveLength(1)
      expect(actionMessages()).not.toContainEqual(["openOptionsPage", undefined])
      unmount()
    })
  })
})
