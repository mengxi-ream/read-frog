// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { atom, getDefaultStore, useAtomValue } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SelectionPopover } from "@/components/ui/selection-popover"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import {
  DEFERRED_SELECTION_OPEN_EVENT,
  EXTERNAL_SELECTION_OPEN_EVENT,
} from "@/utils/constants/selection"
import { SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE } from "@/utils/constants/selection-overlay-layers"
import { isPagePanelOpen, markPagePanelOpen } from "@/utils/page-panels"
import { PROTECTED_HOST_ATTRIBUTE } from "@/utils/select-all"
import { createShadowSelection } from "../../__tests__/composed-selection"
import { PAGE_SELECTION_SURFACE, SelectionSurfaceContext } from "../../selection-surface"
import { selectionSessionAtom } from "../atoms"
import { SelectionToolbar } from "../index"
import { MODAL_DIALOG_HOST_SLOT_ATTRIBUTE } from "../modal-dialog-host"

const MOCK_SELECTED_TEXT = "Selected Text"
/** Before the tests put their own in its place. */
const browserGetSelection = window.getSelection.bind(window)

function SelectionSessionProbe() {
  const session = useAtomValue(selectionSessionAtom)
  return <div data-testid="selection-session">{session?.selectionSnapshot.text ?? "empty"}</div>
}

// Mock child components
vi.mock("../translate-button", () => ({
  TranslateButton: () => null,
}))

vi.mock("../speak-button", () => ({
  SpeakButton: () => null,
  SelectionSpeechProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock("../pinned-items", () => ({
  SelectionToolbarPinnedItems: () => null,
}))

vi.mock("../more-menu", () => ({
  SelectionToolbarMoreMenu: () => <button type="button" data-testid="more-menu" />,
}))

// The slot follows its switch in the config, like the real hook.
vi.mock("../../annotation/provider", async () => {
  const jotai = await import("jotai")
  const configAtoms = await import("@/utils/atoms/config")
  return {
    useAnnotation: () => {
      const selectionToolbar = jotai.useAtomValue(configAtoms.configFieldsAtomMap.selectionToolbar)
      return {
        enabled: selectionToolbar.enabled && (selectionToolbar.annotation?.enabled ?? false),
        mode: false,
        setMode: vi.fn<(mode: boolean) => void>(),
        count: 0,
        annotate: vi.fn<() => boolean>(),
      }
    },
  }
})

vi.mock("../../annotation/toolbar-slot", () => ({
  AnnotateButton: () => null,
  AnnotateReveal: () => null,
  useAnnotateReveal: () => ({
    open: false,
    placement: "left",
    openReveal: vi.fn<() => void>(),
    scheduleClose: vi.fn<() => void>(),
    cancelClose: vi.fn<() => void>(),
  }),
}))

// Mock atoms. The toolbar section is the one the tests set; the toolbar reads it
// both on its own and as part of the whole config.
vi.mock("@/utils/atoms/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/atoms/config")>()
  const configAtom = atom({
    ...actual.configAtom.init,
    selectionToolbar: {
      enabled: true,
      visible: true,
      disabledSelectionToolbarPatterns: [],
      opacity: 100,
      features: {
        translate: {
          enabled: true,
          providerId: "google-translate-default",
          shortcut: "Alt+T",
        },
        speak: { enabled: true },
      },
      annotation: { enabled: true, shortcut: "Alt+Shift+E" },
      customActions: [],
    } as any,
  })
  return {
    ...actual,
    configAtom,
    configFieldsAtomMap: {
      ...actual.configFieldsAtomMap,
      selectionToolbar: atom(
        (get) => get(configAtom).selectionToolbar,
        (get, set, selectionToolbar: any) => {
          set(configAtom, { ...get(configAtom), selectionToolbar })
        },
      ),
    },
  }
})

const store = getDefaultStore()
const DEFAULT_SELECTION_TOOLBAR_CONFIG = store.get(configFieldsAtomMap.selectionToolbar)

describe("selectionToolbar - isInputOrTextarea logic", () => {
  let originalRequestAnimationFrame: typeof requestAnimationFrame
  let rafCallbacks: FrameRequestCallback[]
  let mockSelectionToString: () => string

  beforeEach(async () => {
    await store.set(
      configFieldsAtomMap.selectionToolbar,
      structuredClone(DEFAULT_SELECTION_TOOLBAR_CONFIG),
    )

    // Mock requestAnimationFrame to execute callbacks synchronously
    rafCallbacks = []
    originalRequestAnimationFrame = window.requestAnimationFrame
    window.requestAnimationFrame = vi.fn<(...args: any[]) => any>(
      (callback: FrameRequestCallback) => {
        rafCallbacks.push(callback)
        return 0
      },
    )

    // Initialize mock selection text function
    mockSelectionToString = vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT)

    // Mock window.getSelection with dynamic text
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      type: "Range",
      toString: mockSelectionToString,
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 1,
      }),
      containsNode: vi.fn<(...args: any[]) => any>(() => true),
    }))
  })

  afterEach(() => {
    cleanup()
    window.requestAnimationFrame = originalRequestAnimationFrame
    rafCallbacks = []
    vi.clearAllMocks()
  })

  const setMockSelectionText = (text: string, containsNodeResult = true) => {
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      type: text ? "Range" : "Caret",
      toString: vi.fn<(...args: any[]) => any>(() => text),
      // A blank selection covers no text: a caret, or a space, which a
      // collapsed range stands in for here.
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: text.trim() ? 1 : 0,
      }),
      containsNode: vi.fn<(...args: any[]) => any>(() => containsNodeResult),
    }))
  }

  const clearToolbarState = async () => {
    setMockSelectionText("")
    await act(async () => {
      document.dispatchEvent(new Event("selectionchange"))
    })
    setMockSelectionText(MOCK_SELECTED_TEXT)
  }

  const triggerMouseUpWithSelection = async (target: Element, clientX = 100, clientY = 100) => {
    const mouseUpEvent = new MouseEvent("mouseup", {
      bubbles: true,
      clientX,
      clientY,
    })

    Object.defineProperty(mouseUpEvent, "target", {
      value: target,
      writable: false,
    })

    await act(async () => {
      target.dispatchEvent(mouseUpEvent)
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((cb) => cb(0))
    })
  }

  const expectToolbarVisible = () => {
    expect(document.querySelector(".absolute.z-2147483647")).toHaveClass("opacity-100")
  }

  const expectToolbarHidden = () => {
    expect(document.querySelector(".absolute.z-2147483647")).toHaveClass("opacity-0")
  }

  const getToolbar = () => document.querySelector<HTMLElement>(".absolute.z-2147483647")

  const getToolbarSurface = () =>
    document.querySelector<HTMLElement>("[data-slot='selection-toolbar-surface']")

  const getOverlayRoot = () =>
    document.querySelector<HTMLElement>(`[${SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE}]`)

  const expectOverlayCollapsed = () => {
    expect(getOverlayRoot()).toHaveClass("h-0")
    expect(getOverlayRoot()).toHaveClass("w-0")
    expect(getOverlayRoot()).not.toHaveClass("inset-0")
  }

  it("replays a lazy iframe selection once the toolbar listeners are installed", async () => {
    const view = render(<SelectionToolbar />)
    expect(window.__READ_FROG_SELECTION_TOOLBAR_READY__).toBe(true)
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(DEFERRED_SELECTION_OPEN_EVENT, {
          detail: { text: MOCK_SELECTED_TEXT, x: 100, y: 100 },
        }),
      )
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })
    expectToolbarVisible()
    await clearToolbarState()
    view.unmount()
    expect(window.__READ_FROG_SELECTION_TOOLBAR_READY__).toBe(false)
  })

  it("ignores stale or malformed deferred selections", async () => {
    render(<SelectionToolbar />)
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(DEFERRED_SELECTION_OPEN_EVENT, {
          detail: { text: "Old selection", x: 100, y: 100 },
        }),
      )
      window.dispatchEvent(
        new CustomEvent(DEFERRED_SELECTION_OPEN_EVENT, {
          detail: { text: MOCK_SELECTED_TEXT, x: Number.NaN, y: 100 },
        }),
      )
    })
    expectToolbarHidden()
  })

  it("applies configured opacity on the toolbar surface instead of the overlay host", () => {
    render(<SelectionToolbar />)

    expect(getToolbar()?.style.opacity).toBe("")
    expect(getToolbarSurface()?.style.opacity).toBe("var(--rf-selection-opacity, 1)")
  })

  it("collapses the overlay root to 0x0 while idle so touch gestures are not stolen", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    // Idle: no full-viewport fixed layer. A persistent inset-0 layer makes
    // Chrome claim horizontal touch pans on `touch-action: manipulation`
    // pages and fires pointercancel at page drag gestures (e.g. carousels).
    expectOverlayCollapsed()

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))
    await waitFor(() => {
      expect(getOverlayRoot()).toHaveClass("inset-0")
      expect(getOverlayRoot()).not.toHaveClass("h-0")
    })
  })

  it("keeps the overlay root collapsed when the toolbar is disabled", async () => {
    await store.set(configFieldsAtomMap.selectionToolbar, {
      ...DEFAULT_SELECTION_TOOLBAR_CONFIG,
      enabled: false,
    })
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))

    expect(getOverlayRoot()).toHaveClass("h-0", "w-0")
    expect(getOverlayRoot()).not.toHaveClass("inset-0")
  })

  it("keeps the overlay root collapsed when the current site is disabled", async () => {
    await store.set(configFieldsAtomMap.selectionToolbar, {
      ...DEFAULT_SELECTION_TOOLBAR_CONFIG,
      disabledSelectionToolbarPatterns: [window.location.hostname],
    })
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))

    expect(getOverlayRoot()).toHaveClass("h-0", "w-0")
    expect(getOverlayRoot()).not.toHaveClass("inset-0")
  })

  it("should show toolbar when selecting text in input and target equals activeElement", async () => {
    render(
      <div>
        <SelectionToolbar />
        <input data-testid="test-element" type="text" defaultValue={MOCK_SELECTED_TEXT} />
      </div>,
    )

    const element = screen.getByTestId("test-element")
    const spy = vi.spyOn(document, "activeElement", "get").mockReturnValue(element)

    await triggerMouseUpWithSelection(element)
    await waitFor(() => expectToolbarVisible())

    spy.mockRestore()
  })

  it("should show toolbar when selecting text in textarea and target equals activeElement", async () => {
    render(
      <div>
        <SelectionToolbar />
        <textarea data-testid="test-element" defaultValue={MOCK_SELECTED_TEXT} />
      </div>,
    )

    const element = screen.getByTestId("test-element")
    const spy = vi.spyOn(document, "activeElement", "get").mockReturnValue(element)

    await triggerMouseUpWithSelection(element)
    await waitFor(() => expectToolbarVisible())

    spy.mockRestore()
  })

  // Translate's text box has a toolbar of its own, and Chat's holds what the user is writing.
  it("in the side panel, keeps the toolbar shut for a selection in a text box, and keeps the selection for the menu", async () => {
    render(
      <SelectionSurfaceContext value={{ ...PAGE_SELECTION_SURFACE, kind: "panel" }}>
        <SelectionToolbar />
        <SelectionSessionProbe />
        <textarea data-testid="text-box" defaultValue={MOCK_SELECTED_TEXT} />
        <p data-testid="answer">{MOCK_SELECTED_TEXT}</p>
      </SelectionSurfaceContext>,
    )
    const textBox = screen.getByTestId<HTMLTextAreaElement>("text-box")
    textBox.setSelectionRange(0, MOCK_SELECTED_TEXT.length)
    const spy = vi.spyOn(document, "activeElement", "get").mockReturnValue(textBox)

    await triggerMouseUpWithSelection(textBox)

    expectToolbarHidden()
    expect(screen.getByTestId("selection-session")).toHaveTextContent(MOCK_SELECTED_TEXT)

    // The panel's other text gets the toolbar, as a page's does.
    spy.mockRestore()
    await triggerMouseUpWithSelection(screen.getByTestId("answer"))
    await waitFor(() => expectToolbarVisible())
  })

  it("should not show toolbar when input is activeElement but click target is outside", async () => {
    render(
      <div>
        <SelectionToolbar />
        <input data-testid="input-element" type="text" />
        <div data-testid="outside-div">Outside content</div>
      </div>,
    )

    await clearToolbarState()

    const spy = vi
      .spyOn(document, "activeElement", "get")
      .mockReturnValue(screen.getByTestId("input-element"))

    await triggerMouseUpWithSelection(screen.getByTestId("outside-div"))
    expectToolbarHidden()

    spy.mockRestore()
  })

  it("should not show toolbar when textarea is activeElement but click target is outside", async () => {
    render(
      <div>
        <SelectionToolbar />
        <textarea data-testid="textarea-element" />
        <div data-testid="outside-div">Outside content</div>
      </div>,
    )

    await clearToolbarState()

    const spy = vi
      .spyOn(document, "activeElement", "get")
      .mockReturnValue(screen.getByTestId("textarea-element"))

    await triggerMouseUpWithSelection(screen.getByTestId("outside-div"))
    expectToolbarHidden()

    spy.mockRestore()
  })

  // https://github.com/mengxi-ream/read-frog/issues/2385
  it("keeps the toolbar for a selection across shadow roots, which the browser stringifies blank", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Some text</div>
      </div>,
    )

    await clearToolbarState()

    const host = document.createElement("div")
    const shadowRoot = host.attachShadow({ mode: "open" })
    shadowRoot.innerHTML = `<p>nested reply</p><span id="date"></span>`
    const dateShadowRoot = shadowRoot.querySelector("#date")!.attachShadow({ mode: "open" })
    dateShadowRoot.innerHTML = `<div id="pubdate">5 hours ago</div>`
    screen.getByTestId("test-element").append(host)

    const { selection } = createShadowSelection(
      {
        startContainer: shadowRoot.querySelector("p")!.firstChild!,
        startOffset: 0,
        endContainer: dateShadowRoot.querySelector("#pubdate")!,
        endOffset: 0,
      },
      " \n",
    )
    window.getSelection = vi.fn<(...args: any[]) => any>(() => selection)

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))
    await waitFor(() => expectToolbarVisible())
    expect(getDefaultStore().get(selectionSessionAtom)?.selectionSnapshot.text).toBe("nested reply")

    await act(async () => {
      document.dispatchEvent(new Event("selectionchange"))
    })
    expectToolbarVisible()

    // A click elsewhere collapses it to a caret.
    setMockSelectionText("")
    await act(async () => {
      document.dispatchEvent(new Event("selectionchange"))
    })
    expectToolbarHidden()
  })

  // Shift+Arrow can shrink a selection down to a space: still a Range, with no text.
  it("hides the toolbar and forgets the selection once only whitespace is selected", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Some text</div>
      </div>,
    )

    await clearToolbarState()
    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))
    await waitFor(() => expectToolbarVisible())
    expect(getDefaultStore().get(selectionSessionAtom)?.selectionSnapshot.text).toBe(
      MOCK_SELECTED_TEXT,
    )

    setMockSelectionText(" ")
    await act(async () => {
      document.dispatchEvent(new Event("selectionchange"))
    })
    expectToolbarHidden()
    expect(getDefaultStore().get(selectionSessionAtom)).toBeNull()
  })

  it("keeps the toolbar for text Firefox selects in a text control, which it reports as a caret", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Some text</div>
      </div>,
    )

    await clearToolbarState()
    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))
    await waitFor(() => expectToolbarVisible())

    // The page's selection is a caret; the control holds the selected text.
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      type: "Caret",
      isCollapsed: true,
      toString: () => MOCK_SELECTED_TEXT,
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 0,
      }),
      containsNode: () => true,
    }))
    await act(async () => {
      document.dispatchEvent(new Event("selectionchange"))
    })
    expectToolbarVisible()
  })

  it("records the page the text was selected on as the session's note origin", async () => {
    window.history.replaceState(null, "", "/articles/frogs?page=2")
    document.title = "  Frogs  "
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Some text</div>
      </div>,
    )

    await clearToolbarState()

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))
    await waitFor(() => expectToolbarVisible())

    expect(getDefaultStore().get(selectionSessionAtom)?.noteOrigin).toEqual({
      kind: "webpage",
      url: `${window.location.origin}/articles/frogs?page=2`,
      title: "Frogs",
    })
  })

  it("opens and records the page in Firefox content scripts too (#2470)", async () => {
    // Firefox content scripts see the page's URL objects through Xray wrappers,
    // where the iterators `searchParams` methods return have no Symbol.iterator.
    const searchParamsPrototype = Object.getPrototypeOf(
      new URL("https://example.com/").searchParams,
    )
    const iteratorSpies = (["keys", "values", "entries"] as const).map((method) =>
      vi.spyOn(searchParamsPrototype, method).mockImplementation(() => ({
        next: () => ({ done: true, value: undefined }),
      })),
    )
    window.history.replaceState(null, "", "/articles/frogs?token=secret&page=2")
    document.title = "Frogs"

    try {
      render(
        <div>
          <SelectionToolbar />
          <div data-testid="test-element">Some text</div>
        </div>,
      )

      await clearToolbarState()

      await triggerMouseUpWithSelection(screen.getByTestId("test-element"))
      await waitFor(() => expectToolbarVisible())

      expect(getDefaultStore().get(selectionSessionAtom)?.noteOrigin).toEqual({
        kind: "webpage",
        url: `${window.location.origin}/articles/frogs?page=2`,
        title: "Frogs",
      })
    } finally {
      for (const spy of iteratorSpies) spy.mockRestore()
    }
  })

  it("should keep the toolbar visible on right-click so context menu translation can reuse the selection", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    const target = screen.getByTestId("test-element")

    await triggerMouseUpWithSelection(target)
    await waitFor(() => expectToolbarVisible())

    await act(async () => {
      target.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 2,
          clientX: 100,
          clientY: 100,
        }),
      )
    })

    expectToolbarVisible()
  })

  it("should not show toolbar when selection does not contain the click target when click target is a button", async () => {
    render(
      <div>
        <SelectionToolbar />
        <input data-testid="selected-element" type="text" defaultValue={MOCK_SELECTED_TEXT} />
        <button data-testid="click-element" type="button">
          Click target
        </button>
      </div>,
    )

    await clearToolbarState()

    // Mock selection that doesn't contain the click target
    const clickElement = screen.getByTestId("click-element")
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 1,
      }),
      containsNode: vi.fn<(...args: any[]) => any>((node: Node) => node !== clickElement),
    }))

    await triggerMouseUpWithSelection(clickElement)
    expectToolbarHidden()
  })

  it("should not show toolbar when selection does not contain the clicked button ancestor", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="selected-element">{MOCK_SELECTED_TEXT}</div>
        <button data-testid="click-button" type="button">
          <span data-testid="click-button-label">Click target</span>
        </button>
      </div>,
    )

    await clearToolbarState()

    const clickButton = screen.getByTestId("click-button")
    const clickTarget = screen.getByTestId("click-button-label")

    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 1,
      }),
      containsNode: vi.fn<(...args: any[]) => any>((node: Node) => node !== clickButton),
    }))

    await triggerMouseUpWithSelection(clickTarget)
    expectToolbarHidden()
  })

  it("should not show toolbar when a preserved selection does not contain the clicked video player", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="selected-element">{MOCK_SELECTED_TEXT}</div>
        <video data-testid="video-player" />
      </div>,
    )

    await clearToolbarState()

    const videoPlayer = screen.getByTestId("video-player")
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 1,
      }),
      containsNode: vi.fn<(...args: any[]) => any>((node: Node) => node !== videoPlayer),
    }))

    await triggerMouseUpWithSelection(videoPlayer)
    expectToolbarHidden()
  })

  it("should not show toolbar when shadow DOM retargets button clicks to the host element", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="selected-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    await clearToolbarState()

    const shadowHost = document.createElement("read-frog-selection")
    const shadowButton = document.createElement("button")
    shadowButton.type = "button"
    let dispatchComplete = false

    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 1,
      }),
      containsNode: vi.fn<(...args: any[]) => any>((node: Node) => node !== shadowButton),
    }))

    const mouseUpEvent = new MouseEvent("mouseup", {
      bubbles: true,
      clientX: 100,
      clientY: 100,
      composed: true,
    })

    Object.defineProperty(mouseUpEvent, "target", {
      value: shadowHost,
      writable: false,
    })

    Object.defineProperty(mouseUpEvent, "composedPath", {
      value: () =>
        dispatchComplete ? [] : [shadowButton, shadowHost, document.body, document, window],
    })

    await act(async () => {
      document.dispatchEvent(mouseUpEvent)
      dispatchComplete = true
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((cb) => cb(0))
    })

    expectToolbarHidden()
  })

  it("should not show toolbar when selection boundaries are text nodes inside an overlay root", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="selected-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    await clearToolbarState()

    const overlayRoot = document.createElement("div")
    overlayRoot.setAttribute(SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE, "")
    const overlayTextElement = document.createElement("span")
    overlayTextElement.textContent = MOCK_SELECTED_TEXT
    overlayRoot.appendChild(overlayTextElement)
    document.body.appendChild(overlayRoot)

    const textNode = overlayTextElement.firstChild
    if (!textNode) {
      throw new Error("Missing overlay text node")
    }

    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      anchorNode: textNode,
      focusNode: textNode,
      rangeCount: 1,
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: textNode,
        startOffset: 0,
        endContainer: textNode,
        endOffset: MOCK_SELECTED_TEXT.length,
      }),
      containsNode: vi.fn<(...args: any[]) => any>(() => true),
    }))

    await triggerMouseUpWithSelection(overlayTextElement)
    expectToolbarHidden()
  })

  it("should not show toolbar when the selection is inside a shadow root nested in the overlay", async () => {
    // Production shape: the toolbar and popover live in the extension's shadow
    // root, and a custom action layout renders in its own shadow root inside it.
    const extensionHost = document.createElement("read-frog-selection")
    const extensionRoot = extensionHost.attachShadow({ mode: "open" })
    const mount = document.createElement("div")
    const layoutHost = document.createElement("div")
    extensionRoot.append(mount, layoutHost)
    const layoutRoot = layoutHost.attachShadow({ mode: "open" })
    const layoutText = document.createElement("span")
    layoutText.textContent = MOCK_SELECTED_TEXT
    layoutRoot.append(layoutText)
    const pageElement = document.createElement("p")
    pageElement.textContent = "Page text"
    document.body.append(extensionHost, pageElement)

    render(<SelectionToolbar />, { container: mount })
    await clearToolbarState()

    const textNode = layoutText.firstChild
    if (!textNode) {
      throw new Error("Missing layout text node")
    }

    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      anchorNode: textNode,
      focusNode: textNode,
      rangeCount: 1,
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: textNode,
        startOffset: 0,
        endContainer: textNode,
        endOffset: MOCK_SELECTED_TEXT.length,
      }),
      containsNode: vi.fn<(...args: any[]) => any>(() => true),
    }))

    await triggerMouseUpWithSelection(pageElement)

    expect(extensionRoot.querySelector(".absolute.z-2147483647")).toHaveClass("opacity-0")
  })

  // The subtitle word card does this inside a fullscreen player, so that the
  // player doesn't take its presses.
  it("should not show toolbar when a press inside an overlay is stopped before it reaches the document", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="player" />
      </div>,
    )

    await clearToolbarState()

    const cardHost = document.createElement("div")
    cardHost.addEventListener("mousedown", (event) => event.stopPropagation())
    const cardRoot = cardHost.attachShadow({ mode: "open" })
    cardRoot.innerHTML = `<div ${SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE}><p>${MOCK_SELECTED_TEXT}</p></div>`
    screen.getByTestId("player").append(cardHost)
    const cardText = cardRoot.querySelector("p")!

    await act(async () => {
      cardText.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }))
    })
    const { selection } = createShadowSelection(
      {
        startContainer: cardText.firstChild!,
        startOffset: 0,
        endContainer: cardText.firstChild!,
        endOffset: MOCK_SELECTED_TEXT.length,
      },
      MOCK_SELECTED_TEXT,
    )
    window.getSelection = vi.fn<(...args: any[]) => any>(() => selection)
    await triggerMouseUpWithSelection(cardHost)

    expectToolbarHidden()
  })

  it("should show toolbar when selection contains the clicked button ancestor", async () => {
    render(
      <div>
        <SelectionToolbar />
        <button data-testid="click-button" type="button">
          <span data-testid="click-button-label">Selected button text</span>
        </button>
      </div>,
    )

    await clearToolbarState()

    const clickButton = screen.getByTestId("click-button")
    const clickTarget = screen.getByTestId("click-button-label")

    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 1,
      }),
      containsNode: vi.fn<(...args: any[]) => any>(
        (node: Node) => node === clickButton || clickButton.contains(node),
      ),
    }))

    await triggerMouseUpWithSelection(clickTarget)
    await waitFor(() => expectToolbarVisible())
  })

  it("should show toolbar in input even when selection does not contain click target", async () => {
    render(
      <div>
        <SelectionToolbar />
        <input data-testid="input-element" type="text" defaultValue={MOCK_SELECTED_TEXT} />
      </div>,
    )

    const element = screen.getByTestId("input-element")
    const spy = vi.spyOn(document, "activeElement", "get").mockReturnValue(element)

    // Mock selection that doesn't contain the click target
    // But this should still show toolbar because it's an input element
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 1,
      }),
      containsNode: vi.fn<(...args: any[]) => any>(() => false),
    }))

    await triggerMouseUpWithSelection(element)
    await waitFor(() => expectToolbarVisible())

    spy.mockRestore()
  })

  it("keeps aria-hidden off the toolbar in both hidden and visible states", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    const toolbar = document.querySelector<HTMLElement>(".absolute.z-2147483647")
    if (!toolbar) {
      throw new Error("Selection toolbar is missing")
    }

    expect(toolbar).not.toHaveAttribute("aria-hidden")

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))
    await waitFor(() => expectToolbarVisible())

    expect(toolbar).not.toHaveAttribute("aria-hidden")
  })
})

describe("selectionToolbar - positioning logic", () => {
  let originalRequestAnimationFrame: typeof requestAnimationFrame
  let rafCallbacks: FrameRequestCallback[]
  let selectionRects: DOMRect[]
  let rangeInvalid: boolean
  let getClientRectsDescriptor: PropertyDescriptor | undefined
  let getBoundingClientRectDescriptor: PropertyDescriptor | undefined
  let visualViewportDescriptor: PropertyDescriptor | undefined
  let resizeObserverDescriptor: PropertyDescriptor | undefined

  const createRect = ({
    left,
    top,
    width,
    height,
  }: {
    left: number
    top: number
    width: number
    height: number
  }) =>
    ({
      x: left,
      y: top,
      top,
      right: left + width,
      bottom: top + height,
      left,
      width,
      height,
      toJSON: () => ({}),
    }) as DOMRect

  beforeEach(async () => {
    await store.set(
      configFieldsAtomMap.selectionToolbar,
      structuredClone(DEFAULT_SELECTION_TOOLBAR_CONFIG),
    )

    // Mock requestAnimationFrame to execute callbacks synchronously
    rafCallbacks = []
    originalRequestAnimationFrame = window.requestAnimationFrame
    window.requestAnimationFrame = vi.fn<(...args: any[]) => any>(
      (callback: FrameRequestCallback) => {
        rafCallbacks.push(callback)
        return 0
      },
    )

    // Mock window.getSelection with valid selection
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 1,
      }),
      containsNode: vi.fn<(...args: any[]) => any>(() => true),
    }))

    selectionRects = [createRect({ left: 100, top: 100, width: 100, height: 20 })]
    rangeInvalid = false
    getClientRectsDescriptor = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects")
    getBoundingClientRectDescriptor = Object.getOwnPropertyDescriptor(
      Range.prototype,
      "getBoundingClientRect",
    )
    visualViewportDescriptor = Object.getOwnPropertyDescriptor(window, "visualViewport")
    resizeObserverDescriptor = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver")
    Reflect.deleteProperty(window, "visualViewport")
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => {
        if (rangeInvalid) throw new Error("detached range")
        return selectionRects
      },
    })
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => {
        if (rangeInvalid) throw new Error("detached range")
        return selectionRects[0] ?? createRect({ left: 0, top: 0, width: 0, height: 0 })
      },
    })

    // Mock window dimensions
    Object.defineProperty(window, "innerHeight", {
      writable: true,
      configurable: true,
      value: 800,
    })

    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 1200,
    })

    Object.defineProperty(window, "scrollX", {
      writable: true,
      configurable: true,
      value: 0,
    })

    Object.defineProperty(window, "scrollY", {
      writable: true,
      configurable: true,
      value: 0,
    })
  })

  afterEach(() => {
    cleanup()
    window.requestAnimationFrame = originalRequestAnimationFrame
    rafCallbacks = []
    if (getClientRectsDescriptor) {
      Object.defineProperty(Range.prototype, "getClientRects", getClientRectsDescriptor)
    } else {
      Reflect.deleteProperty(Range.prototype, "getClientRects")
    }
    if (getBoundingClientRectDescriptor) {
      Object.defineProperty(
        Range.prototype,
        "getBoundingClientRect",
        getBoundingClientRectDescriptor,
      )
    } else {
      Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
    }
    if (visualViewportDescriptor) {
      Object.defineProperty(window, "visualViewport", visualViewportDescriptor)
    } else {
      Reflect.deleteProperty(window, "visualViewport")
    }
    if (resizeObserverDescriptor) {
      Object.defineProperty(globalThis, "ResizeObserver", resizeObserverDescriptor)
    } else {
      Reflect.deleteProperty(globalThis, "ResizeObserver")
    }
    vi.clearAllMocks()
  })

  const triggerMouseDownAndUp = async (
    target: Element,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
  ) => {
    selectionRects = [
      createRect({
        left: Math.min(startX, endX),
        top: Math.min(startY, endY),
        width: Math.max(Math.abs(endX - startX), 1),
        height: Math.max(Math.abs(endY - startY), 20),
      }),
    ]

    const mouseDownEvent = new MouseEvent("mousedown", {
      bubbles: true,
      composed: true,
      clientX: startX,
      clientY: startY,
    })

    const mouseUpEvent = new MouseEvent("mouseup", {
      bubbles: true,
      composed: true,
      clientX: endX,
      clientY: endY,
    })

    Object.defineProperty(mouseDownEvent, "target", {
      value: target,
      writable: false,
    })

    Object.defineProperty(mouseUpEvent, "target", {
      value: target,
      writable: false,
    })

    await act(async () => {
      target.dispatchEvent(mouseDownEvent)
    })

    await act(async () => {
      target.dispatchEvent(mouseUpEvent)
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((cb) => cb(0))
    })
  }

  const getToolbarElement = () => {
    return document.querySelector(".absolute.z-2147483647") as HTMLElement
  }

  const mockToolbarDimensions = (toolbar: HTMLElement, width: number, height: number) => {
    Object.defineProperty(toolbar, "offsetWidth", {
      writable: true,
      configurable: true,
      value: width,
    })
    Object.defineProperty(toolbar, "offsetHeight", {
      writable: true,
      configurable: true,
      value: height,
    })
  }

  it("renders inside the highest fixed viewport layer", () => {
    render(<SelectionToolbar />)

    expect(getToolbarElement().parentElement).toHaveClass(
      "fixed",
      "inset-0",
      "pointer-events-none",
      "z-2147483647",
    )
  })

  it("moves its shadow host into a selected native modal before showing the toolbar", async () => {
    const extensionHost = document.createElement("read-frog-selection")
    const shadowRoot = extensionHost.attachShadow({ mode: "open" })
    const mount = document.createElement("div")
    shadowRoot.append(mount)
    document.body.append(extensionHost)

    const dialog = document.createElement("dialog")
    const selectedText = document.createTextNode("Selected inside modal")
    const target = document.createElement("p")
    target.append(selectedText)
    dialog.append(target)
    dialog.open = true
    document.body.append(dialog)
    const matches = dialog.matches.bind(dialog)
    const matchesSpy = vi
      .spyOn(dialog, "matches")
      .mockImplementation((selector) => (selector === ":modal" ? true : matches(selector)))
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: () => MOCK_SELECTED_TEXT,
      getRangeAt: () => ({
        startContainer: selectedText,
        startOffset: 0,
        endContainer: selectedText,
        endOffset: selectedText.length,
      }),
      containsNode: () => true,
    }))

    render(<SelectionToolbar />, { container: mount })
    await triggerMouseDownAndUp(target, 100, 100, 200, 200)

    const slot = dialog.querySelector(`[${MODAL_DIALOG_HOST_SLOT_ATTRIBUTE}]`)
    const toolbar = shadowRoot.querySelector<HTMLElement>(".absolute.z-2147483647")
    expect(slot?.contains(extensionHost)).toBe(true)
    expect(toolbar).toHaveClass("opacity-100")

    if (!toolbar) {
      throw new Error("Selection toolbar is missing from the modal host")
    }

    mockToolbarDimensions(toolbar, 200, 50)
    selectionRects = [createRect({ left: 100, top: -200, width: 100, height: 100 })]

    await act(async () => {
      document.body.dispatchEvent(new Event("scroll"))
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })

    expect(slot?.contains(extensionHost)).toBe(true)
    expect(toolbar).toHaveClass("pointer-events-auto", "opacity-100")
    expect(toolbar).not.toHaveAttribute("inert")
    expect(toolbar.style.top).toBe("25px")
    matchesSpy.mockRestore()
  })

  it("pins an ebook selection by the box the reader sends", async () => {
    await store.set(configFieldsAtomMap.selectionToolbar, {
      ...DEFAULT_SELECTION_TOOLBAR_CONFIG,
      placement: "above",
    })
    render(<SelectionToolbar />)
    const toolbar = getToolbarElement()
    mockToolbarDimensions(toolbar, 200, 50)

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(EXTERNAL_SELECTION_OPEN_EVENT, {
          detail: {
            requestId: "req-1",
            text: "Selected ebook text",
            contextParagraphs: [],
            rect: { top: 300, left: 40, width: 400, height: 60 },
            anchor: { x: 240, y: 350 },
            direction: "bottom-right",
          },
        }),
      )
    })

    expect(toolbar.style.left).toBe("240px")
    expect(toolbar.style.top).toBe("242px")
  })

  it("should clamp toolbar position within left boundary", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    const target = screen.getByTestId("test-element")

    // Try to position toolbar at x=5 (less than MARGIN which is 10)
    await triggerMouseDownAndUp(target, 5, 100, 5, 100)

    await waitFor(() => {
      const toolbar = getToolbarElement()
      expect(toolbar).toBeTruthy()
      // Should be clamped to at least MARGIN (10px)
      const leftValue = Number.parseInt(toolbar.style.left, 10)
      expect(leftValue).toBeGreaterThanOrEqual(10)
    })
  })

  it("should clamp toolbar position within top boundary", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    const target = screen.getByTestId("test-element")

    // Try to position toolbar at y=5 (less than MARGIN)
    await triggerMouseDownAndUp(target, 100, 5, 100, 5)

    await waitFor(() => {
      const toolbar = getToolbarElement()
      expect(toolbar).toBeTruthy()
      // Should be clamped to at least MARGIN (10px)
      const topValue = Number.parseInt(toolbar.style.top, 10)
      expect(topValue).toBeGreaterThanOrEqual(10)
    })
  })

  it("should clamp toolbar position within right boundary", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    const target = screen.getByTestId("test-element")

    // Try to position toolbar at x=1195 (close to clientWidth of 1200)
    await triggerMouseDownAndUp(target, 100, 100, 1195, 100)

    await waitFor(() => {
      const toolbar = getToolbarElement()
      expect(toolbar).toBeTruthy()

      // Mock toolbar dimensions for jsdom (no layout engine)
      // Using a realistic toolbar width of 200px
      const mockToolbarWidth = 200
      mockToolbarDimensions(toolbar, mockToolbarWidth, 50)

      // Trigger position update with mocked dimensions
      // Simulate what updatePosition does: rightBoundary = clientWidth - tooltipWidth - MARGIN = 1200 - 200 - 25 = 975
      // Since mouseUp is at x=1195, toolbar should be clamped to left <= 975
      // Manually trigger updatePosition by dispatching a scroll event
      act(() => {
        window.dispatchEvent(new Event("scroll"))
        const callbacks = [...rafCallbacks]
        rafCallbacks = []
        callbacks.forEach((cb) => cb(0))
      })
    })

    await waitFor(() => {
      const toolbar = getToolbarElement()
      const leftValue = Number.parseInt(toolbar.style.left, 10)
      const toolbarWidth = toolbar.offsetWidth
      // Should be clamped within right boundary
      // rightBoundary = clientWidth - tooltipWidth - MARGIN = 1200 - 200 - 25 = 975
      expect(leftValue).toBeLessThanOrEqual(975)
      expect(leftValue + toolbarWidth + 25).toBeLessThanOrEqual(1200) // left + width + margin <= clientWidth
    })
  })

  it("should clamp toolbar position within bottom boundary", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    const target = screen.getByTestId("test-element")

    // Try to position toolbar at y=795 (close to innerHeight of 800)
    await triggerMouseDownAndUp(target, 100, 100, 100, 795)

    await waitFor(() => {
      const toolbar = getToolbarElement()
      expect(toolbar).toBeTruthy()

      // Mock toolbar dimensions for jsdom (no layout engine)
      // Using a realistic toolbar height of 50px
      const mockToolbarHeight = 50
      mockToolbarDimensions(toolbar, 200, mockToolbarHeight)

      // Trigger position update with mocked dimensions. The viewport bottom boundary is
      // 800 - 50 - 25 = 725, so a mouseup at y=795 must be clamped.
      // Manually trigger updatePosition by dispatching a scroll event
      act(() => {
        window.dispatchEvent(new Event("scroll"))
        const callbacks = [...rafCallbacks]
        rafCallbacks = []
        callbacks.forEach((cb) => cb(0))
      })
    })

    await waitFor(() => {
      const toolbar = getToolbarElement()
      const topValue = Number.parseInt(toolbar.style.top, 10)
      const toolbarHeight = toolbar.offsetHeight
      // Should be clamped within the visual viewport bottom boundary.
      expect(topValue).toBeLessThanOrEqual(725)
      expect(topValue + toolbarHeight + 25).toBeLessThanOrEqual(800) // top + height + margin <= innerHeight
    })
  })

  it("should keep client coordinates independent from window scroll offsets", async () => {
    Object.defineProperty(window, "scrollY", {
      writable: true,
      configurable: true,
      value: 200,
    })

    Object.defineProperty(window, "scrollX", {
      writable: true,
      configurable: true,
      value: 50,
    })

    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    const target = screen.getByTestId("test-element")

    await triggerMouseDownAndUp(target, 100, 100, 100, 100)

    await waitFor(() => {
      const toolbar = getToolbarElement()
      expect(toolbar).toBeTruthy()
      const topValue = Number.parseInt(toolbar.style.top, 10)
      expect(topValue).toBe(120)
    })
  })

  it("should follow a selection when body is the scroll container", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    await triggerMouseDownAndUp(screen.getByTestId("test-element"), 100, 100, 200, 200)
    const toolbar = getToolbarElement()
    const initialTop = Number.parseInt(toolbar.style.top, 10)
    selectionRects = [createRect({ left: 100, top: 50, width: 100, height: 100 })]

    await act(async () => {
      document.body.dispatchEvent(new Event("scroll"))
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })

    expect(Number.parseInt(toolbar.style.top, 10)).toBe(initialTop - 50)
  })

  it("should follow a selection inside a nested scroll container", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="scroller">
          <div data-testid="test-element">Test content</div>
        </div>
      </div>,
    )

    await triggerMouseDownAndUp(screen.getByTestId("test-element"), 100, 100, 200, 200)
    const toolbar = getToolbarElement()
    const initialTop = Number.parseInt(toolbar.style.top, 10)
    selectionRects = [createRect({ left: 100, top: 25, width: 100, height: 100 })]

    await act(async () => {
      screen.getByTestId("scroller").dispatchEvent(new Event("scroll"))
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })

    expect(Number.parseInt(toolbar.style.top, 10)).toBe(initialTop - 75)
  })

  it("should follow a selection when a scroller lives inside shadow DOM", async () => {
    const shadowHost = document.createElement("div")
    const shadowRoot = shadowHost.attachShadow({ mode: "open" })
    const target = document.createElement("span")
    const textNode = document.createTextNode("Shadow selection")
    target.append(textNode)
    shadowRoot.append(target)
    document.body.append(shadowHost)
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: () => MOCK_SELECTED_TEXT,
      getRangeAt: () => ({
        startContainer: textNode,
        startOffset: 0,
        endContainer: textNode,
        endOffset: textNode.length,
      }),
      containsNode: () => true,
    }))

    render(<SelectionToolbar />)
    await triggerMouseDownAndUp(target, 100, 100, 200, 200)
    const toolbar = getToolbarElement()
    const initialTop = Number.parseInt(toolbar.style.top, 10)
    selectionRects = [createRect({ left: 100, top: 20, width: 100, height: 100 })]

    await act(async () => {
      shadowRoot.dispatchEvent(new Event("scroll"))
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })

    expect(Number.parseInt(toolbar.style.top, 10)).toBe(initialTop - 80)
  })

  it("should pin above-viewport selections to the top edge and resume tracking on re-entry", async () => {
    render(
      <div>
        <SelectionToolbar />
        <SelectionSessionProbe />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    await triggerMouseDownAndUp(screen.getByTestId("test-element"), 100, 100, 200, 200)
    const toolbar = getToolbarElement()
    mockToolbarDimensions(toolbar, 200, 50)
    selectionRects = [createRect({ left: 100, top: -200, width: 100, height: 100 })]

    await act(async () => {
      document.body.dispatchEvent(new Event("scroll"))
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })

    expect(toolbar).toHaveClass("pointer-events-auto", "opacity-100")
    expect(toolbar).not.toHaveAttribute("inert")
    expect(screen.getByTitle("Close selection toolbar")).toBeEnabled()
    expect(toolbar.style.left).toBe("200px")
    expect(toolbar.style.top).toBe("25px")
    expect(screen.getByTestId("selection-session")).toHaveTextContent(MOCK_SELECTED_TEXT)

    selectionRects = [createRect({ left: 300, top: 300, width: 100, height: 100 })]
    await act(async () => {
      document.body.dispatchEvent(new Event("scroll"))
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })

    expect(toolbar).toHaveClass("pointer-events-auto", "opacity-100")
    expect(toolbar.style.left).toBe("400px")
    expect(toolbar.style.top).toBe("420px")
    expect(screen.getByTestId("selection-session")).toHaveTextContent(MOCK_SELECTED_TEXT)
  })

  it("should pin a diagonally offscreen selection to the bottom-right corner", async () => {
    render(
      <div>
        <SelectionToolbar />
        <SelectionSessionProbe />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    await triggerMouseDownAndUp(screen.getByTestId("test-element"), 100, 100, 200, 200)
    const toolbar = getToolbarElement()
    mockToolbarDimensions(toolbar, 200, 50)
    selectionRects = [createRect({ left: 1400, top: 900, width: 100, height: 100 })]

    await act(async () => {
      document.body.dispatchEvent(new Event("scroll"))
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })

    expect(toolbar).toHaveClass("pointer-events-auto", "opacity-100")
    expect(toolbar).not.toHaveAttribute("inert")
    expect(toolbar.style.left).toBe("975px")
    expect(toolbar.style.top).toBe("725px")
    expect(screen.getByTestId("selection-session")).toHaveTextContent(MOCK_SELECTED_TEXT)
  })

  it("should still hide and clear a selection session when its range becomes invalid", async () => {
    render(
      <div>
        <SelectionToolbar />
        <SelectionSessionProbe />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    await triggerMouseDownAndUp(screen.getByTestId("test-element"), 100, 100, 200, 200)
    expect(screen.getByTestId("selection-session")).toHaveTextContent(MOCK_SELECTED_TEXT)
    rangeInvalid = true

    await act(async () => {
      document.body.dispatchEvent(new Event("scroll"))
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })

    expect(getToolbarElement()).toHaveClass("pointer-events-none", "opacity-0")
    expect(getToolbarElement()).toHaveAttribute("inert")
    expect(screen.getByTestId("selection-session")).toHaveTextContent("empty")
  })

  it("should remeasure and clamp when the visual viewport is resized", async () => {
    const visualViewport = Object.assign(new EventTarget(), {
      offsetLeft: 0,
      offsetTop: 0,
      width: 1200,
      height: 800,
    })
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: visualViewport,
    })
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    await triggerMouseDownAndUp(screen.getByTestId("test-element"), 800, 500, 850, 570)
    const toolbar = getToolbarElement()
    mockToolbarDimensions(toolbar, 200, 50)
    visualViewport.width = 860
    visualViewport.height = 600

    await act(async () => {
      visualViewport.dispatchEvent(new Event("resize"))
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })

    expect(toolbar.style.left).toBe("635px")
    expect(toolbar.style.top).toBe("525px")
  })

  it("should re-clamp when ResizeObserver reports a toolbar size change", async () => {
    let resizeCallback: ResizeObserverCallback | null = null
    class ResizeObserverMock {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback
      }

      observe() {}
      disconnect() {}
    }
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: ResizeObserverMock,
    })
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Test content</div>
      </div>,
    )

    await triggerMouseDownAndUp(screen.getByTestId("test-element"), 900, 600, 1100, 700)
    const toolbar = getToolbarElement()
    mockToolbarDimensions(toolbar, 300, 100)

    await act(async () => {
      resizeCallback?.([], {} as ResizeObserver)
      const callbacks = [...rafCallbacks]
      rafCallbacks = []
      callbacks.forEach((callback) => callback(0))
    })

    expect(toolbar.style.left).toBe("875px")
    expect(toolbar.style.top).toBe("675px")
  })
})

describe("selectionToolbar - on a phone", () => {
  const mockedGetSelection = window.getSelection

  beforeEach(async () => {
    await store.set(
      configFieldsAtomMap.selectionToolbar,
      structuredClone(DEFAULT_SELECTION_TOOLBAR_CONFIG),
    )
    vi.useFakeTimers()
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0",
    )
    window.getSelection = browserGetSelection
    // jsdom lays nothing out.
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  })

  afterEach(() => {
    cleanup()
    browserGetSelection()?.removeAllRanges()
    window.getSelection = mockedGetSelection
    Reflect.deleteProperty(Range.prototype, "getClientRects")
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  const isToolbarOpen = () =>
    document.querySelector(".absolute.z-2147483647")!.classList.contains("opacity-100")

  async function renderToolbar() {
    render(
      <>
        <SelectionToolbar />
        <SelectionSessionProbe />
      </>,
    )
    // Not there until the phone has said what it hides (utils/control-visibility.ts).
    await act(async () => {})
  }

  const openDeferred = (text: string) =>
    act(async () => {
      window.dispatchEvent(
        new CustomEvent(DEFERRED_SELECTION_OPEN_EVENT, { detail: { text, x: 100, y: 100 } }),
      )
    })

  it("follows a handle of the selection it was loaded for, as the first one in a frame", async () => {
    await renderToolbar()
    const text = document.body.appendChild(document.createElement("p"))
    text.textContent = "Berlin is long and the lakes"
    const select = (end: number) =>
      browserGetSelection()!.setBaseAndExtent(text.firstChild!, 0, text.firstChild!, end)
    select(6)
    await openDeferred("Berlin")
    expect(screen.getByTestId("selection-session")).toHaveTextContent("Berlin")

    await act(async () => {
      select(28)
      document.dispatchEvent(new Event("selectionchange"))
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByTestId("selection-session")).toHaveTextContent(
      "Berlin is long and the lakes",
    )
  })

  it("says it is open, and closes with its selection as a picture's list opens", async () => {
    await renderToolbar()
    const text = document.body.appendChild(document.createElement("p"))
    text.textContent = "Berlin is long and the lakes"
    browserGetSelection()!.setBaseAndExtent(text.firstChild!, 0, text.firstChild!, 6)
    await openDeferred("Berlin")
    expect([isToolbarOpen(), isPagePanelOpen("selectionToolbar")]).toEqual([true, true])

    let closeList = () => {}
    await act(async () => {
      closeList = markPagePanelOpen("pictureList")
    })
    expect([isToolbarOpen(), isPagePanelOpen("selectionToolbar")]).toEqual([false, false])
    expect(browserGetSelection()!.toString()).toBe("")
    await act(async () => closeList())
  })

  it("opens for a tablet's mouse as the button is let go, and for no mouseup a tap sends", async () => {
    await renderToolbar()
    const text = document.body.appendChild(document.createElement("p"))
    text.textContent = "Berlin is long and the lakes"
    const press = (pointerType: string) => {
      text.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType }))
      text.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
      browserGetSelection()!.setBaseAndExtent(text.firstChild!, 0, text.firstChild!, 14)
      document.dispatchEvent(new Event("selectionchange"))
    }
    const letGo = () =>
      act(async () => {
        text.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }))
        vi.advanceTimersByTime(50)
      })

    await act(async () => press("touch"))
    await letGo()
    expect(isToolbarOpen()).toBe(false)

    await act(async () => {
      press("mouse")
      vi.advanceTimersByTime(1000)
    })
    expect(isToolbarOpen()).toBe(false)
    await letGo()
    expect(isToolbarOpen()).toBe(true)
    expect(screen.getByTestId("selection-session")).toHaveTextContent("Berlin is long")
  })

  it("waits for the tap on it that the browser drops the selection for", async () => {
    await renderToolbar()
    const text = document.body.appendChild(document.createElement("p"))
    text.textContent = "Berlin is long and the lakes"
    const openFor = async () => {
      browserGetSelection()!.setBaseAndExtent(text.firstChild!, 0, text.firstChild!, 6)
      await openDeferred("Berlin")
    }
    const button = () => document.querySelector(".absolute.z-2147483647 button")!
    const pressAndDrop = (target: Element) =>
      act(async () => {
        const press = new Event("touchstart", { bubbles: true })
        target.dispatchEvent(Object.assign(press, { changedTouches: [] }))
        browserGetSelection()!.removeAllRanges()
        document.dispatchEvent(new Event("selectionchange"))
      })

    for (const [type, staysOpen] of [
      ["touchend", true],
      ["touchcancel", false],
    ] as const) {
      await openFor()
      await pressAndDrop(button())
      expect(isToolbarOpen()).toBe(true)
      await act(async () => {
        button().dispatchEvent(new Event(type, { bubbles: true }))
      })
      expect(isToolbarOpen()).toBe(staysOpen)
    }

    await openFor()
    await pressAndDrop(text)
    expect(isToolbarOpen()).toBe(false)
  })

  it.each([
    PROTECTED_HOST_ATTRIBUTE,
    // All that the list of a picture in a site's dialog has.
    OVERLAY_HOST_ATTRIBUTE,
  ])("stays closed for text of our own, whose selection Edge has in <body>: %s", async (mark) => {
    await renderToolbar()
    const host = document.body.appendChild(document.createElement("div"))
    const root = host.attachShadow({ mode: "open" })
    root.innerHTML = "<p>Travellers</p>"
    const text = root.querySelector("p")!.firstChild!
    const { selection } = createShadowSelection(
      { startContainer: text, startOffset: 0, endContainer: text, endOffset: 10 },
      "Travellers",
    )
    window.getSelection = () => selection
    await openDeferred("Travellers")
    expect(isToolbarOpen()).toBe(true)

    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
    })
    host.setAttribute(mark, "")
    await openDeferred("Travellers")
    expect(isToolbarOpen()).toBe(false)
  })

  // A hold sends none of the events that close a window on a computer.
  it.each([
    { name: "closes the last word's window", pinned: false, isStillOpen: false },
    { name: "leaves a pinned window", pinned: true, isStillOpen: true },
  ])("$name as the next word is held", async ({ pinned, isStillOpen }) => {
    await renderToolbar()
    render(
      <SelectionPopover.Root defaultOpen defaultPinned={pinned} anchor={{ x: 0, y: 0 }}>
        <SelectionPopover.Content>
          <SelectionPopover.Body>Travellers</SelectionPopover.Body>
        </SelectionPopover.Content>
      </SelectionPopover.Root>,
    )
    // It takes the focus a moment after it is there, and with it, in jsdom, the selection.
    await act(async () => {})
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    const text = document.body.appendChild(document.createElement("p"))
    text.textContent = "Berlin is long and the lakes"

    await act(async () => {
      text.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }))
      browserGetSelection()!.setBaseAndExtent(text.firstChild!, 0, text.firstChild!, 6)
      document.dispatchEvent(new Event("selectionchange"))
    })
    expect(screen.queryByText("Travellers")).not.toBeNull()

    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.queryByText("Travellers") !== null).toBe(isStillOpen)
    expect(isToolbarOpen()).toBe(true)
    expect(screen.getByTestId("selection-session")).toHaveTextContent("Berlin")
  })

  it("leaves a window open for its own text, also with a handle dragged up onto the page", async () => {
    await renderToolbar()
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
    })
    const host = document.body.appendChild(document.createElement("div"))
    host.setAttribute(PROTECTED_HOST_ATTRIBUTE, "")
    const container = host.attachShadow({ mode: "open" })
    render(
      <SelectionPopover.Root defaultOpen anchor={{ x: 0, y: 0 }}>
        <SelectionPopover.Content container={container}>
          <SelectionPopover.Body data-testid="body">Travellers</SelectionPopover.Body>
        </SelectionPopover.Content>
      </SelectionPopover.Root>,
    )
    const readText = () => container.querySelector('[data-testid="body"]')?.firstChild
    const text = readText()!
    const page = document.body.appendChild(document.createElement("p"))
    page.textContent = "Berlin"
    for (const startContainer of [text, page.firstChild!]) {
      const { selection } = createShadowSelection(
        { startContainer, startOffset: 0, endContainer: text, endOffset: 10 },
        "Travellers",
      )
      window.getSelection = () => selection
      await openDeferred("Travellers")
      expect(readText()).toBe(text)
      expect(isToolbarOpen()).toBe(false)
    }
  })
})
