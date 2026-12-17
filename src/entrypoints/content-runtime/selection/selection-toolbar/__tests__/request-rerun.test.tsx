// @vitest-environment jsdom
import type { ReactElement, ReactNode } from "react"
import type { SelectionFollowUp } from "@/components/ui/selection-popover/follow-up"
import type {
  BackgroundStructuredObjectStreamSnapshot,
  BackgroundTextStreamSnapshot,
} from "@/types/background-stream"
import type { Config } from "@/types/config/config"
import { GOOGLE_TRANSLATE_PROVIDER_ID, isLLMProviderConfig } from "@read-frog/providers"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { customActionRequestAtom } from "@/components/custom-action/atoms"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { prepareTranslationText } from "@/utils/host/translate/text-preparation"
import { onSelectionLookup } from "../../selection-lookups"
import { buildContextSnapshot, createRangeSnapshot, normalizeSelectedText } from "../../utils"
import { selectionSessionAtom, setSelectionStateAtom } from "../atoms"
import { SelectionCustomActionProvider } from "../custom-action-button/provider"
import { SelectionToolbar } from "../index"
import { SelectionToolbarPinnedItems } from "../pinned-items"
import { SelectionSpeechProvider } from "../speak-button"
import { TranslateButton } from "../translate-button"
import { SelectionTranslationProvider } from "../translate-button/provider"

const streamBackgroundTextMock = vi.fn<(...args: any[]) => any>()
const streamBackgroundStructuredObjectMock = vi.fn<(...args: any[]) => any>()
const translateTextCoreMock = vi.fn<(...args: any[]) => any>()
const getOrCreateWebPageContextMock = vi.fn<(...args: any[]) => any>().mockResolvedValue(null)
const getOrGenerateWebPageSummaryMock = vi.fn<(...args: any[]) => any>()
const toastAddMock = vi.fn<(...args: any[]) => any>()
const onMessageMock = vi.fn<(...args: any[]) => any>()
const maybeFireNoteSuggestionMock = vi.fn<(...args: any[]) => any>()
const originalGetSelection = window.getSelection
const { followUpCards } = vi.hoisted(() => ({ followUpCards: [] as unknown[] }))
const DEFAULT_DICTIONARY_ACTION = getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar)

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

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: {
    useSession: () => ({
      data: null,
      isPending: false,
    }),
  },
}))

vi.mock("@/components/ui/selection-popover", async () => {
  const React = await import("react")

  interface PopoverContextValue {
    anchor?: { x: number; y: number } | null
    open: boolean
    pinned: boolean
    setPinned: (value: boolean | ((value: boolean) => boolean)) => void
    requestOpen: (anchor?: { x: number; y: number } | null) => void
    onOpenChange?: (open: boolean) => void
  }

  const PopoverContext = React.createContext<PopoverContextValue | null>(null)

  function usePopoverContext() {
    const context = React.use(PopoverContext)
    if (!context) {
      throw new Error("SelectionPopover components must be used within SelectionPopover.Root.")
    }
    return context
  }

  function Root({
    anchor,
    children,
    open,
    actionsRef,
    onAnchorChange,
    onOpenChange,
    onReuseRequest,
  }: {
    anchor?: { x: number; y: number } | null
    children: React.ReactNode
    open: boolean
    actionsRef?: React.RefObject<{
      requestOpen: (anchor?: { x: number; y: number } | null) => void
    } | null>
    onAnchorChange?: (anchor: { x: number; y: number } | null) => void
    onOpenChange?: (open: boolean) => void
    onReuseRequest?: (details: { anchor: { x: number; y: number } | null }) => void
  }) {
    const [pinned, setUncontrolledPinned] = React.useState(false)

    const setPinned = React.useCallback((value: boolean | ((value: boolean) => boolean)) => {
      setUncontrolledPinned(value)
      // oxlint-disable-next-line react/memo-dependencies -- test double; a stable identity is what the rerun assertion measures
    }, [])

    // Mirrors the real Root: closing always resets the pin.
    const handleOpenChange = React.useCallback(
      (nextOpen: boolean) => {
        if (!nextOpen) {
          setUncontrolledPinned(false)
        }
        onOpenChange?.(nextOpen)
      },
      // oxlint-disable-next-line react/memo-dependencies -- test double; a stable identity is what the rerun assertion measures
      [onOpenChange],
    )

    // Mirrors the real Root's requestOpen decision: pinned popovers are
    // reused in place, open ones restart on the next frame.
    const requestOpen = React.useCallback(
      (nextAnchor: { x: number; y: number } | null = null) => {
        if (open && pinned) {
          onReuseRequest?.({ anchor: nextAnchor ?? null })
          return
        }

        if (open) {
          handleOpenChange(false)
          requestAnimationFrame(() => {
            if (nextAnchor) {
              onAnchorChange?.(nextAnchor)
            }
            handleOpenChange(true)
          })
          return
        }

        if (nextAnchor) {
          onAnchorChange?.(nextAnchor)
        }
        handleOpenChange(true)
      },
      [handleOpenChange, onAnchorChange, onReuseRequest, open, pinned],
    )

    React.useImperativeHandle(actionsRef, () => ({ requestOpen }), [requestOpen])

    const contextValue = React.useMemo(
      () => ({ anchor, open, pinned, setPinned, requestOpen, onOpenChange: handleOpenChange }),
      [anchor, open, pinned, setPinned, requestOpen, handleOpenChange],
    )
    return <PopoverContext value={contextValue}>{children}</PopoverContext>
  }

  function Trigger({
    children,
    onClick,
    ...props
  }: React.ComponentProps<"button"> & {
    children: React.ReactNode
  }) {
    const { requestOpen } = usePopoverContext()
    return (
      <button
        {...props}
        type="button"
        onClick={(event) => {
          onClick?.(event)
          const rect = event.currentTarget.getBoundingClientRect()
          requestOpen({ x: rect.left, y: rect.top })
        }}
      >
        {children}
      </button>
    )
  }

  function Content({ children, finalFocus }: { children: React.ReactNode; finalFocus?: boolean }) {
    const { anchor, open } = usePopoverContext()
    return open ? (
      <div
        data-testid="selection-popover-content"
        data-anchor-x={anchor?.x}
        data-anchor-y={anchor?.y}
        data-final-focus={finalFocus === false ? "false" : undefined}
        data-rf-selection-overlay-root=""
      >
        {children}
      </div>
    ) : null
  }

  function Body({
    children,
    ref,
    ...props
  }: React.ComponentProps<"div"> & { ref?: React.Ref<HTMLDivElement> }) {
    return (
      <div ref={ref} {...props}>
        {children}
      </div>
    )
  }

  function Close() {
    const { onOpenChange } = usePopoverContext()
    return (
      <button type="button" aria-label="Close" onClick={() => onOpenChange?.(false)}>
        Close
      </button>
    )
  }

  function Pin() {
    const { pinned, setPinned } = usePopoverContext()
    const label = pinned ? "Unpin popover" : "Pin popover"
    return (
      <button
        type="button"
        aria-label={label}
        aria-pressed={pinned}
        onClick={() => setPinned((prev) => !prev)}
      >
        Pin
      </button>
    )
  }

  function Footer({ children }: { children: React.ReactNode }) {
    return <div>{children}</div>
  }

  return {
    SelectionPopover: {
      Root,
      Trigger,
      Content,
      Header: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
      Body,
      Footer,
      Pin,
      Close,
    },
    useSelectionPopoverOverlayProps: () => ({
      container: undefined,
      positionerClassName: undefined,
    }),
  }
})

vi.mock("@/components/ui/selection-popover/selection-toolbar-title-content", () => ({
  SelectionToolbarTitleContent: ({ title }: { title: string }) => <div>{title}</div>,
}))

vi.mock("@/components/ui/selection-popover/selection-toolbar-footer-content", () => ({
  SelectionToolbarFooterContent: ({
    children,
    followUp,
    paragraphsText,
    onRegenerate,
    regenerateClassName,
    start,
    titleText,
  }: {
    children?: ReactNode
    followUp?: SelectionFollowUp
    paragraphsText: string | null | undefined
    onRegenerate: () => void
    regenerateClassName?: string
    start?: ReactNode
    titleText: string | null | undefined
  }) => (
    <div>
      <span data-testid="footer-title">{titleText}</span>
      <span data-testid="footer-paragraphs">{paragraphsText}</span>
      {children}
      <button
        type="button"
        aria-label="Regenerate"
        data-highlighted={regenerateClassName ? "" : undefined}
        onClick={onRegenerate}
      >
        Regenerate
      </button>
      {followUp ? (
        // Hands over the card as the question would.
        <button
          type="button"
          aria-label="Ask follow-up"
          disabled={followUp.pending}
          onClick={() => followUpCards.push(followUp.getCard())}
        >
          Ask follow-up
        </button>
      ) : (
        start
      )}
    </div>
  ),
  SelectionToolbarProviderSelect: ({
    onChange,
    providers,
    value,
  }: {
    onChange: (id: string) => void
    providers: Array<{ id: string; disabled?: boolean; kind?: string }>
    value: string
  }) => {
    // Skip the hosted system entries so the pick stays aligned with
    // findAlternateLLMProviderId, which predicts from local providers only.
    const nextProvider = providers.find(
      (provider) =>
        provider.id !== value && provider.disabled !== true && provider.kind !== "system",
    )

    return (
      <button
        type="button"
        aria-label="Change provider"
        disabled={!nextProvider}
        onClick={() => {
          if (nextProvider) {
            onChange(nextProvider.id)
          }
        }}
      >
        Change provider
      </button>
    )
  },
}))

vi.mock("../translate-button/translation-content", async () => {
  const { use } = await import("react")
  const { ReadAloudSourceContext } =
    await import("@/components/read-aloud-language/use-read-aloud-selection")
  return {
    TranslationContent: ({
      sourceEdit,
      translatedText,
      targetLanguage,
      isTranslating,
    }: {
      sourceEdit: {
        text: string | null
        setEditing: (editing: boolean) => void
        setTyped: (text: string) => void
        commit: (text: string) => void
      }
      translatedText: string | undefined
      targetLanguage: string
      isTranslating: boolean
    }) => (
      <div data-testid="translation-content">
        <span data-testid="translation-selection">{sourceEdit.text}</span>
        {/* The source editor's ✓, with the text the reader fixed it to. */}
        <button type="button" onClick={() => sourceEdit.commit("Fixed text")}>
          confirm-source-edit
        </button>
        {/* The source editor opened and typed in, without ✓. */}
        <button
          type="button"
          onClick={() => {
            sourceEdit.setEditing(true)
            sourceEdit.setTyped("Typed text")
          }}
        >
          type-source-edit
        </button>
        <span data-testid="translation-result">{translatedText ?? ""}</span>
        <span data-testid="translation-language">{targetLanguage}</span>
        <span data-testid="translation-status">{String(isTranslating)}</span>
        {/* The selection its source speaker reads, by its key. */}
        <span data-testid="translation-read-aloud-key">{use(ReadAloudSourceContext)?.key}</span>
      </div>
    ),
  }
})

vi.mock("@/components/layout-host/custom-action-layout-view", () => ({
  CustomActionLayoutView: ({
    source,
    value,
  }: {
    source: string
    value: Record<string, unknown> | null
  }) => (
    <pre data-testid="custom-action-layout" data-layout-source={source}>
      {JSON.stringify(value)}
    </pre>
  ),
}))

vi.mock("@/utils/content-script/background-stream-client", () => ({
  streamBackgroundText: (...args: unknown[]) => streamBackgroundTextMock(...args),
  streamBackgroundStructuredObject: (...args: unknown[]) =>
    streamBackgroundStructuredObjectMock(...args),
}))

vi.mock("@/utils/host/translate/translate-text", () => ({
  translateTextCore: (...args: unknown[]) => translateTextCoreMock(...args),
}))

vi.mock("@/utils/host/translate/webpage-context", () => ({
  getOrCreateWebPageContext: (...args: unknown[]) => getOrCreateWebPageContextMock(...args),
}))

vi.mock("@/utils/host/translate/webpage-summary", () => ({
  getOrGenerateWebPageSummary: (...args: unknown[]) => getOrGenerateWebPageSummaryMock(...args),
}))

// The note suggestion's own request is not under test here, only what a
// translation run hands it.
vi.mock("@/components/note-suggestion/use-note-suggestion", () => {
  const noop = () => {}
  return {
    useNoteSuggestion: () => ({
      suggestion: null,
      maybeFire: (...args: unknown[]) => maybeFireNoteSuggestionMock(...args),
      cancel: noop,
      resetSession: noop,
      markShownOnce: noop,
    }),
  }
})

vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: {
    add: (...args: unknown[]) => toastAddMock(...args),
  },
}))

vi.mock("@/utils/message", () => ({
  onMessage: (...args: unknown[]) => onMessageMock(...args),
  sendMessage: vi.fn<(...args: any[]) => any>(),
}))

function cloneConfig(config: Config): Config {
  return JSON.parse(JSON.stringify(config)) as Config
}

/**
 * The config with the side panel on or off, in storage too: the config atom reads it again as
 * it mounts. A card's footer has Ask follow-up with a side panel, and the provider picker
 * without one.
 */
async function withSidePanel(on: boolean) {
  const config = cloneConfig(DEFAULT_CONFIG)
  config.sidePanel.enabled = on
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  return config
}

function createRangeFor(node: Node) {
  const range = document.createRange()
  range.selectNodeContents(node)
  return range
}

function createRangeAcrossNodes(startNode: Text, endNode: Text) {
  const range = document.createRange()
  range.setStart(startNode, 0)
  range.setEnd(endNode, endNode.textContent?.length ?? 0)
  return range
}

type TestStore = ReturnType<typeof createStore>

function setSelectionState(
  store: TestStore,
  {
    range,
    text,
  }: {
    range?: Range | null
    text?: string | null
  },
) {
  if (text === undefined && !range) {
    store.set(setSelectionStateAtom, { selection: null, context: null })
    return
  }

  const normalizedText =
    text !== undefined ? normalizeSelectedText(text) : normalizeSelectedText(range?.toString())
  const selection = {
    text: normalizedText,
    ranges: range ? [createRangeSnapshot(range)] : [],
  }

  store.set(setSelectionStateAtom, {
    selection,
    context:
      selection.ranges.length > 0 && selection.text !== "" ? buildContextSnapshot(selection) : null,
  })
}

// As the toolbar records a selection the ebook reader relays from a book
// section: no ranges in this frame, only where it ended.
function setRelayedEbookSelection(store: TestStore) {
  store.set(setSelectionStateAtom, {
    selection: { text: "punched", ranges: [], anchor: { x: 240, y: 138 }, fromOtherFrame: true },
    context: { text: "My mom punched me.", paragraphs: ["My mom punched me."] },
    noteOrigin: null,
  })
}

function createDeferredPromise<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void

  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })

  return { promise, resolve, reject }
}

function mockWindowSelection(range: Range | null) {
  window.getSelection = vi.fn<(...args: any[]) => any>(() => {
    if (!range) {
      return null
    }

    return {
      anchorNode: range.startContainer,
      focusNode: range.endContainer,
      rangeCount: 1,
      toString: () => range.toString(),
      getRangeAt: () => range,
      containsNode: vi.fn<(...args: any[]) => any>(() => false),
    }
  })
}

function getRegisteredMessageHandler(name: string): (message: { data: unknown }) => void {
  // The provider re-registers when the selection session changes, so the last
  // registration is the only live one.
  const registration = onMessageMock.mock.calls.findLast((call) => call[0] === name)
  if (!registration) {
    throw new Error(`Message handler not registered: ${name}`)
  }

  return registration[1] as (message: { data: unknown }) => void
}

// Presses `shortcut` ("Alt+Shift+D") on the page, as the browser fires it, and returns the
// event: a shortcut that ran claims it (default prevented).
function pressShortcut(shortcut = "Alt+T") {
  const parts = shortcut.split("+")
  const key = parts.at(-1)!
  const event = new KeyboardEvent("keydown", {
    key: parts.includes("Shift") ? key.toUpperCase() : key.toLowerCase(),
    code: `Key${key.toUpperCase()}`,
    altKey: parts.includes("Alt"),
    shiftKey: parts.includes("Shift"),
    ctrlKey: parts.includes("Control"),
    metaKey: parts.includes("Meta"),
    bubbles: true,
    cancelable: true,
  })
  document.body.dispatchEvent(event)
  return event
}

function pressShortcutInAct(shortcut?: string) {
  let event!: KeyboardEvent
  act(() => {
    event = pressShortcut(shortcut)
  })
  return event
}

function createRect({
  bottom,
  height,
  left,
  right,
  top,
  width,
}: {
  bottom: number
  height: number
  left: number
  right: number
  top: number
  width: number
}) {
  return {
    bottom,
    height,
    left,
    right,
    top,
    width,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

function mockLiveRangeRects(
  rects: DOMRect[],
  boundingRect = createRect({
    bottom: 0,
    height: 0,
    left: 0,
    right: 0,
    top: 0,
    width: 0,
  }),
) {
  const previousGetClientRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects")
  const previousGetBoundingClientRect = Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getBoundingClientRect",
  )

  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: vi.fn<(...args: any[]) => any>(() => rects),
  })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: vi.fn<(...args: any[]) => any>(() => boundingRect),
  })

  return () => {
    if (previousGetClientRects) {
      Object.defineProperty(Range.prototype, "getClientRects", previousGetClientRects)
    } else {
      Reflect.deleteProperty(Range.prototype, "getClientRects")
    }

    if (previousGetBoundingClientRect) {
      Object.defineProperty(Range.prototype, "getBoundingClientRect", previousGetBoundingClientRect)
    } else {
      Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
    }
  }
}

function createStructuredObjectSnapshot(
  output: Record<string, unknown>,
): BackgroundStructuredObjectStreamSnapshot {
  return {
    output,
    thinking: {
      status: "complete",
      text: "",
    },
  }
}

function findAlternateLLMProviderId(config: Config, currentProviderId: string) {
  return config.providersConfig.find(
    (provider) => provider.id !== currentProviderId && isLLMProviderConfig(provider),
  )?.id
}

function setSelectionToolbarTranslateProvider(config: Config, providerId: string) {
  config.selectionToolbar.features.translate.providerId = providerId
}

function renderWithProviders(ui: ReactElement, store = createStore()) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })

  const view = render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <TooltipProvider>
          <SelectionTranslationProvider>
            <SelectionCustomActionProvider>
              <SelectionSpeechProvider>{ui}</SelectionSpeechProvider>
            </SelectionCustomActionProvider>
          </SelectionTranslationProvider>
        </TooltipProvider>
      </Provider>
    </QueryClientProvider>,
  )

  return {
    ...view,
    queryClient,
    store,
  }
}

async function openTooltip(trigger: HTMLElement) {
  fireEvent.mouseEnter(trigger)
  fireEvent.focus(trigger)

  await waitFor(() => {
    expect(document.querySelector("[data-slot='tooltip-content']")).toBeTruthy()
  })
}

describe("selection toolbar requests", () => {
  beforeEach(() => {
    getOrCreateWebPageContextMock.mockResolvedValue(null)
    getOrGenerateWebPageSummaryMock.mockResolvedValue(undefined)
  })

  afterEach(async () => {
    cleanup()
    document.body.innerHTML = ""
    window.getSelection = originalGetSelection
    followUpCards.length = 0
    vi.resetAllMocks()
    await fakeBrowser.storage.local.remove(CONFIG_STORAGE_KEY)
  })

  describe("Ask follow-up", () => {
    it("keeps the provider picker when there is no side panel to answer in", async () => {
      translateTextCoreMock.mockResolvedValue("translated")
      const store = createStore()
      store.set(configAtom, await withSidePanel(false))
      setSelectionState(store, { text: "Selected text" })
      renderWithProviders(<TranslateButton />, store)

      fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Change provider" })).toBeInTheDocument(),
      )
      expect(screen.queryByRole("button", { name: "Ask follow-up" })).not.toBeInTheDocument()
    })

    it("hands over the translation once it is done, in the provider picker's place", async () => {
      const run = createDeferredPromise<string>()
      translateTextCoreMock.mockReturnValueOnce(run.promise)
      const store = createStore()
      const config = await withSidePanel(true)
      store.set(configAtom, config)
      setSelectionState(store, { text: "Selected text" })
      renderWithProviders(<TranslateButton />, store)

      fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

      const ask = await screen.findByRole("button", { name: "Ask follow-up" })
      expect(screen.queryByRole("button", { name: "Change provider" })).not.toBeInTheDocument()
      await waitFor(() => expect(ask).toBeDisabled())

      await act(async () => {
        run.resolve("翻译好的文字")
        await Promise.resolve()
      })
      await waitFor(() => expect(ask).toBeEnabled())
      fireEvent.click(ask)

      expect(followUpCards).toEqual([
        {
          source: { kind: "translation" },
          name: "action.translation",
          targetCode: config.language.targetCode,
          selection: "Selected text",
          answer: "翻译好的文字",
          provider: expect.stringMatching(/.+/),
        },
      ])
    })

    it("hands over an action's answer, with the action's name and icon", async () => {
      streamBackgroundStructuredObjectMock.mockResolvedValue(
        createStructuredObjectSnapshot({ summary: "A short summary" }),
      )
      const paragraph = document.createElement("p")
      paragraph.textContent = "Selected text inside a paragraph."
      document.body.appendChild(paragraph)
      const store = createStore()
      const config = await withSidePanel(true)
      store.set(configAtom, config)
      setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
      renderWithProviders(<SelectionToolbarPinnedItems />, store)
      const action = DEFAULT_DICTIONARY_ACTION

      act(() => {
        paragraph.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 }))
      })
      await act(async () => {
        getRegisteredMessageHandler("openSelectionCustomActionFromContextMenu")({
          data: { actionId: action.id, selectionText: "Selected text" },
        })
        await Promise.resolve()
      })
      const ask = await screen.findByRole("button", { name: "Ask follow-up" })
      await waitFor(() => expect(ask).toBeEnabled())
      fireEvent.click(ask)

      expect(followUpCards).toEqual([
        {
          source: { kind: "action", actionId: action.id },
          name: action.name,
          ...(action.icon && { icon: action.icon }),
          targetCode: config.language.targetCode,
          selection: "Selected text",
          answer: { summary: "A short summary" },
          provider: expect.stringMatching(/.+/),
        },
      ])
    })
  })

  it("does not rerun translation on passive config refresh, but reruns when request values change", async () => {
    translateTextCoreMock.mockResolvedValue("translated once")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    const view = renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    const refreshedConfig = cloneConfig(store.get(configAtom))
    act(() => {
      store.set(configAtom, refreshedConfig)
    })
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <Provider store={store}>
          <TooltipProvider>
            <SelectionTranslationProvider>
              <SelectionCustomActionProvider>
                <TranslateButton />
              </SelectionCustomActionProvider>
            </SelectionTranslationProvider>
          </TooltipProvider>
        </Provider>
      </QueryClientProvider>,
    )

    await act(async () => {
      await Promise.resolve()
    })

    expect(translateTextCoreMock).toHaveBeenCalledTimes(1)

    const updatedConfig = cloneConfig(store.get(configAtom))
    updatedConfig.language.targetCode = "ja"

    act(() => {
      store.set(configAtom, updatedConfig)
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })

    expect(translateTextCoreMock.mock.calls[1]?.[0]).toMatchObject({
      langConfig: expect.objectContaining({
        targetCode: "ja",
      }),
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-status").textContent).toBe("false")
    })
    // Speaking the translation uses the voice for the language it is in.
    expect(screen.getByTestId("translation-language").textContent).toBe("ja")
  })

  it("asks for the Built-in AI status only once the translation popover opens", async () => {
    translateTextCoreMock.mockResolvedValue("translated once")
    const { sendMessage } = await import("@/utils/message")
    const statusRequests = () =>
      vi
        .mocked(sendMessage)
        .mock.calls.filter(
          ([name, data]) =>
            name === "backgroundFetch" &&
            String((data as { url?: unknown } | undefined)?.url).includes("hostedAi/status"),
        )

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    // The selection app mounts on every page and in every frame: loading a
    // page alone must not reach the server.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(statusRequests()).toHaveLength(0)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(statusRequests().length).toBeGreaterThan(0)
    })
  })

  it("renders the translation tooltip as non-interactive and closes it on hover leave", async () => {
    translateTextCoreMock.mockResolvedValue("translated once")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    const trigger = screen.getByRole("button", { name: "action.translation" })
    await openTooltip(trigger)

    const tooltip = document.querySelector("[data-slot='tooltip-content']")
    expect(tooltip).toHaveTextContent("action.translation")
    expect(tooltip).toHaveClass("pointer-events-none")

    fireEvent.mouseLeave(trigger)
    fireEvent.blur(trigger)
    await waitFor(() => {
      expect(document.querySelector("[data-slot='tooltip-content']")).toBeNull()
    })
  })

  it("opts out of focus restoration when closing the translation popover", async () => {
    translateTextCoreMock.mockResolvedValue("translated once")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(screen.getByTestId("selection-popover-content")).toHaveAttribute(
        "data-final-focus",
        "false",
      )
    })
  })

  it("reruns standard translation from the footer and ignores stale results from older runs", async () => {
    const firstRun = createDeferredPromise<string>()
    const secondRun = createDeferredPromise<string>()

    translateTextCoreMock
      .mockImplementationOnce(() => firstRun.promise)
      .mockImplementationOnce(() => secondRun.promise)
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })

    await act(async () => {
      firstRun.resolve("stale result")
      await Promise.resolve()
    })

    expect(screen.getByTestId("translation-result").textContent).toBe("")
    expect(screen.getByTestId("translation-status").textContent).toBe("true")

    await act(async () => {
      secondRun.resolve("fresh result")
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-result").textContent).toBe("fresh result")
    })
    expect(screen.getByTestId("translation-status").textContent).toBe("false")
  })

  it("translates the reader's fix of the selected text on Regenerate, not before", async () => {
    translateTextCoreMock.mockResolvedValue("translated")
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))
    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })
    expect(screen.getByRole("button", { name: "Regenerate" })).not.toHaveAttribute(
      "data-highlighted",
    )

    fireEvent.click(screen.getByRole("button", { name: "confirm-source-edit" }))

    expect(screen.getByTestId("translation-selection").textContent).toBe("Fixed text")
    expect(screen.getByRole("button", { name: "Regenerate" })).toHaveAttribute("data-highlighted")
    // Confirming runs nothing: the translation stays the selection's.
    await act(async () => {
      await Promise.resolve()
    })
    expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    expect(maybeFireNoteSuggestionMock).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })
    expect(translateTextCoreMock.mock.calls[1]?.[0]).toMatchObject({ text: "Fixed text" })
    expect(maybeFireNoteSuggestionMock.mock.calls[1]?.[0]).toMatchObject({
      selectionText: "Fixed text",
      savedSelectionText: "Fixed text",
    })
    expect(screen.getByTestId("translation-selection").textContent).toBe("Fixed text")
    expect(screen.getByRole("button", { name: "Regenerate" })).not.toHaveAttribute(
      "data-highlighted",
    )
  })

  it("translates what the open source editor holds on Regenerate", async () => {
    translateTextCoreMock.mockResolvedValue("translated")
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))
    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })
    fireEvent.click(screen.getByRole("button", { name: "type-source-edit" }))
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })
    expect(translateTextCoreMock.mock.calls[1]?.[0]).toMatchObject({ text: "Typed text" })
    expect(screen.getByTestId("translation-selection").textContent).toBe("Typed text")
  })

  it("drops the fix of the selected text when the popover closes", async () => {
    translateTextCoreMock.mockResolvedValue("translated")
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))
    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })
    fireEvent.click(screen.getByRole("button", { name: "confirm-source-edit" }))
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))
    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })

    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(3)
    })
    expect(translateTextCoreMock.mock.calls[2]?.[0]).toMatchObject({ text: "Selected text" })
    expect(screen.getByTestId("translation-selection").textContent).toBe("Selected text")
  })

  it("keeps the original page selection session when selecting text inside the translation popover", async () => {
    translateTextCoreMock.mockResolvedValue("Overlay panel content")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Original page paragraph with surrounding context."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, {
      text: "Original page selection",
      range: createRangeFor(paragraph),
    })
    renderWithProviders(<SelectionToolbar />, store)

    const toolbarTranslateButton = document.querySelector<HTMLButtonElement>(
      "button[aria-label='action.translation']",
    )
    if (!toolbarTranslateButton) {
      throw new Error("Selection toolbar translate trigger is missing")
    }

    fireEvent.click(toolbarTranslateButton)

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(screen.getByTestId("translation-result").textContent).toBe("Overlay panel content")
    })
    expect(screen.getByTestId("footer-paragraphs").textContent).toBe(
      "Original page paragraph with surrounding context.",
    )

    const overlayText = screen.getByTestId("translation-result")
    const overlaySelectionRange = createRangeFor(overlayText)
    const requestAnimationFrameSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0)
        return 0
      })

    mockWindowSelection(overlaySelectionRange)

    fireEvent.mouseDown(overlayText)
    document.dispatchEvent(new Event("selectionchange"))
    fireEvent.mouseUp(overlayText)

    await act(async () => {
      await Promise.resolve()
    })

    requestAnimationFrameSpy.mockRestore()

    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    fireEvent.click(toolbarTranslateButton)

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })

    expect(translateTextCoreMock.mock.calls[0]?.[0]).toMatchObject({
      text: "Original page selection",
    })
    expect(translateTextCoreMock.mock.calls[1]?.[0]).toMatchObject({
      text: "Original page selection",
    })
    expect(screen.getByTestId("footer-paragraphs").textContent).toBe(
      "Original page paragraph with surrounding context.",
    )
  })

  it("aborts llm translations when the popover closes without surfacing an error", async () => {
    const streamCalls: Array<{
      signal?: AbortSignal
      onChunk?: (data: BackgroundTextStreamSnapshot) => void
    }> = []
    translateTextCoreMock.mockResolvedValue("")

    streamBackgroundTextMock.mockImplementation(
      (
        _payload,
        options: {
          signal?: AbortSignal
          onChunk?: (data: BackgroundTextStreamSnapshot) => void
        },
      ) => {
        streamCalls.push({ signal: options.signal, onChunk: options.onChunk })

        return new Promise<BackgroundTextStreamSnapshot>((_resolve, reject) => {
          options.signal?.addEventListener("abort", () => {
            reject(new DOMException("aborted", "AbortError"))
          })
        })
      },
    )

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    const updatedConfig = cloneConfig(store.get(configAtom))
    setSelectionToolbarTranslateProvider(updatedConfig, "openai-default")
    act(() => {
      store.set(configAtom, updatedConfig)
    })

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(streamBackgroundTextMock).toHaveBeenCalledTimes(1)
    })

    fireEvent.click(screen.getByRole("button", { name: "Close" }))

    expect(streamCalls[0]?.signal?.aborted).toBe(true)

    await act(async () => {
      await Promise.resolve()
    })

    expect(toastAddMock).not.toHaveBeenCalled()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByTestId("translation-content")).toBeNull()
  })

  it("does not start llm streaming after the popover closes while webpage context is still loading", async () => {
    const pendingContext = createDeferredPromise<{
      url: string
      webTitle: string
      webContent: string
    } | null>()

    getOrCreateWebPageContextMock.mockImplementation(() => pendingContext.promise)
    streamBackgroundTextMock.mockResolvedValue({
      output: "Should not stream",
      thinking: {
        status: "complete",
        text: "",
      },
    })

    const store = createStore()
    const updatedConfig = cloneConfig(DEFAULT_CONFIG)
    setSelectionToolbarTranslateProvider(updatedConfig, "openai-default")
    store.set(configAtom, updatedConfig)
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(getOrCreateWebPageContextMock).toHaveBeenCalled()
    })

    fireEvent.click(screen.getByRole("button", { name: "Close" }))

    await act(async () => {
      pendingContext.resolve({
        url: "https://example.com/article",
        webTitle: "Article title",
        webContent: "Article body",
      })
      await Promise.resolve()
    })

    expect(streamBackgroundTextMock).not.toHaveBeenCalled()
    expect(toastAddMock).not.toHaveBeenCalled()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByTestId("translation-content")).toBeNull()
  })

  it("renders translate errors inline and clears them after a successful rerun", async () => {
    translateTextCoreMock
      .mockRejectedValueOnce(new Error("Standard translation failed"))
      .mockResolvedValueOnce("Recovered translation")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const store = createStore()
    store.set(configAtom, await withSidePanel(false))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("translationHub.translationFailed")
    expect(alert).toHaveTextContent("Standard translation failed")
    expect(toastAddMock).not.toHaveBeenCalled()

    const translationContent = screen.getByTestId("translation-content")
    expect(
      translationContent.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      alert.compareDocumentPosition(screen.getByRole("button", { name: "Change provider" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-result").textContent).toBe("Recovered translation")
    })
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("replaces the raw stale-context error with a reload hint", async () => {
    translateTextCoreMock.mockRejectedValueOnce(new Error("Extension context invalidated."))
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("translation.extensionContextInvalidated")
    expect(alert).not.toHaveTextContent("Extension context invalidated.")
  })

  it("shows a precheck alert when the translate provider is unavailable", async () => {
    const store = createStore()
    const updatedConfig = cloneConfig(DEFAULT_CONFIG)
    updatedConfig.selectionToolbar.features.translate.providerId = "missing-provider-id"

    store.set(configAtom, updatedConfig)
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("translationHub.translationFailed")
    expect(alert).toHaveTextContent("options.selectionToolbar.errors.providerUnavailable")
    expect(translateTextCoreMock).not.toHaveBeenCalled()
    expect(streamBackgroundTextMock).not.toHaveBeenCalled()
  })

  it("shows translations identical to the original text", async () => {
    translateTextCoreMock.mockResolvedValue("Selected text")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-status").textContent).toBe("false")
    })

    expect(screen.getByTestId("translation-result").textContent).toBe("Selected text")
  })

  // #2466: Google collapsed the newlines of a multi-paragraph selection, and
  // its zh-TW model then cut the run-on text short after the second paragraph.
  it("asks translate providers to keep a multi-paragraph selection's line breaks", async () => {
    translateTextCoreMock.mockResolvedValue("第一段。\n\n第二段。")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const config = cloneConfig(DEFAULT_CONFIG)
    setSelectionToolbarTranslateProvider(config, GOOGLE_TRANSLATE_PROVIDER_ID)
    const store = createStore()
    store.set(configAtom, config)
    setSelectionState(store, { text: "First paragraph.\n\nSecond paragraph." })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })
    expect(translateTextCoreMock.mock.calls[0]?.[0]).toMatchObject({
      text: "First paragraph.\n\nSecond paragraph.",
      providerConfig: {
        kind: "local",
        config: expect.objectContaining({ provider: "google-translate" }),
      },
      preserveLineBreaks: true,
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-status").textContent).toBe("false")
    })
  })

  // A note keeps the selection as a custom action run keeps it. Translation
  // prepares its own copy, which drops invisible joiners such as the one that
  // holds an emoji sequence together.
  it("hands the note suggestion the selection as a custom action run saves it", async () => {
    translateTextCoreMock.mockResolvedValue("I am a coder.")
    const coder = String.fromCodePoint(0x1f469, 0x200d, 0x1f4bb)
    const selected = `I am a ${coder}.`
    const config = cloneConfig(DEFAULT_CONFIG)
    const store = createStore()
    store.set(configAtom, config)
    setSelectionState(store, { text: selected })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(maybeFireNoteSuggestionMock).toHaveBeenCalledTimes(1)
    })
    const input = maybeFireNoteSuggestionMock.mock.calls[0]![0]
    expect(input.savedSelectionText).toBe(normalizeSelectedText(selected))
    expect(input.savedSelectionText).toContain(coder)
    expect(input.selectionText).toBe(prepareTranslationText(selected))
    expect(input.selectionText).not.toContain(coder)
  })

  it("opens selection translation from the context menu and tracks the context-menu surface", async () => {
    translateTextCoreMock.mockResolvedValue("Context menu result")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<TranslateButton />, store)

    act(() => {
      paragraph.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          button: 2,
          clientX: 140,
          clientY: 180,
        }),
      )
    })

    const handler = getRegisteredMessageHandler("openSelectionTranslationFromContextMenu")

    await act(async () => {
      handler({ data: { selectionText: "Selected text" } })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-result").textContent).toBe("Context menu result")
    })

    const { sendMessage } = await import("@/utils/message")
    expect(vi.mocked(sendMessage)).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      expect.objectContaining({
        feature: "selection_translation",
        surface: "context_menu",
        outcome: "success",
      }),
    )
  })

  it("reuses the same captured session for cross-node context-menu translation", async () => {
    translateTextCoreMock.mockResolvedValue("Cross-node result")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const container = document.createElement("div")
    const firstBlock = document.createElement("div")
    firstBlock.textContent = "As long as you're alive,"
    const secondBlock = document.createElement("div")
    secondBlock.textContent = "there's no bad ending."
    container.append(firstBlock, secondBlock)
    document.body.appendChild(container)

    const startNode = firstBlock.firstChild
    const endNode = secondBlock.firstChild
    if (!(startNode instanceof Text) || !(endNode instanceof Text)) {
      throw new TypeError("Expected text nodes for cross-node selection test")
    }

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, {
      text: "As long as you're alive, there's no bad ending.",
      range: createRangeAcrossNodes(startNode, endNode),
    })
    renderWithProviders(<TranslateButton />, store)

    act(() => {
      container.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          button: 2,
          clientX: 180,
          clientY: 220,
        }),
      )
    })

    const handler = getRegisteredMessageHandler("openSelectionTranslationFromContextMenu")

    await act(async () => {
      handler({
        data: {
          selectionText: "As long as you're alive,\nthere's no bad ending.",
        },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    expect(screen.getByTestId("translation-selection").textContent).toBe(
      "As long as you're alive, there's no bad ending.",
    )
    expect(screen.getByTestId("footer-paragraphs").textContent).toContain(
      "As long as you're alive,",
    )
    expect(screen.getByTestId("footer-paragraphs").textContent).toContain("there's no bad ending.")
    expect(toastAddMock).not.toHaveBeenCalled()
  })

  it("opens a context-menu translation of a selection relayed from the ebook reader at its end", async () => {
    translateTextCoreMock.mockResolvedValue("Ebook result")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setRelayedEbookSelection(store)
    renderWithProviders(<TranslateButton />, store)

    // The right-click happened inside the book's iframe, so this frame saw no
    // contextmenu event to take the anchor from.
    const handler = getRegisteredMessageHandler("openSelectionTranslationFromContextMenu")

    await act(async () => {
      handler({ data: { selectionText: "punched", fromEbookSection: true } })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    const content = screen.getByTestId("selection-popover-content")
    expect(content).toHaveAttribute("data-anchor-x", "240")
    expect(content).toHaveAttribute("data-anchor-y", "138")
    expect(screen.getByTestId("translation-selection").textContent).toBe("punched")
    expect(toastAddMock).not.toHaveBeenCalled()
  })

  it("ignores a right-click this frame recorded for a context menu opened in an ebook section", async () => {
    translateTextCoreMock.mockResolvedValue("Ebook result")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Reader page header."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Reader page header.", range: createRangeFor(paragraph) })
    renderWithProviders(<TranslateButton />, store)

    // A right-click on this frame's own text, a moment before the book selection.
    act(() => {
      paragraph.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 40, clientY: 20 }),
      )
    })
    act(() => {
      setRelayedEbookSelection(store)
    })

    await act(async () => {
      getRegisteredMessageHandler("openSelectionTranslationFromContextMenu")({
        data: { selectionText: "punched", fromEbookSection: true },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    const content = screen.getByTestId("selection-popover-content")
    expect(content).toHaveAttribute("data-anchor-x", "240")
    expect(content).toHaveAttribute("data-anchor-y", "138")
    expect(screen.getByTestId("translation-selection").textContent).toBe("punched")
  })

  it("translates the menu's text, not this frame's own selection, for a context menu opened in an ebook section", async () => {
    translateTextCoreMock.mockResolvedValue("Ebook result")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Reader page header."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    // The reader cleared its relayed selection; this frame still has its own.
    setSelectionState(store, { text: "Reader page header.", range: createRangeFor(paragraph) })
    renderWithProviders(<TranslateButton />, store)

    await act(async () => {
      getRegisteredMessageHandler("openSelectionTranslationFromContextMenu")({
        data: { selectionText: "punched", fromEbookSection: true },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    expect(screen.getByTestId("translation-selection").textContent).toBe("punched")
    expect(toastAddMock).not.toHaveBeenCalled()
  })

  it("shows a toast when the context menu request cannot recover a selection snapshot", async () => {
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    renderWithProviders(<TranslateButton />, store)

    const handler = getRegisteredMessageHandler("openSelectionTranslationFromContextMenu")

    act(() => {
      handler({ data: { selectionText: "Missing selection" } })
    })

    expect(toastAddMock).toHaveBeenCalledWith({
      type: "error",
      title: "options.selectionToolbar.errors.missingSelection",
    })
    expect(translateTextCoreMock).not.toHaveBeenCalled()
  })

  it("opens selection translation from the shortcut and tracks the shortcut surface", async () => {
    translateTextCoreMock.mockResolvedValue("Shortcut result")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<TranslateButton />, store)

    const shortcutCallback = () => pressShortcut()

    await act(async () => {
      shortcutCallback()
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-result").textContent).toBe("Shortcut result")
    })

    const { sendMessage } = await import("@/utils/message")
    expect(vi.mocked(sendMessage)).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      expect.objectContaining({
        feature: "selection_translation",
        surface: "shortcut",
        outcome: "success",
      }),
    )
  })

  it.each([
    [
      "on the site",
      (config: Config) => {
        config.selectionToolbar.disabledSelectionToolbarPatterns = [window.location.hostname]
      },
    ],
    [
      "on all sites",
      (config: Config) => {
        config.selectionToolbar.visible = false
      },
    ],
  ])(
    "opens selection translation from the shortcut while the toolbar is hidden %s",
    async (_, hide) => {
      translateTextCoreMock.mockResolvedValue("Toolbar disabled shortcut result")
      getOrCreateWebPageContextMock.mockResolvedValue(null)

      const paragraph = document.createElement("p")
      paragraph.textContent = "Selected text inside a paragraph."
      document.body.appendChild(paragraph)

      const config = cloneConfig(DEFAULT_CONFIG)
      hide(config)

      const store = createStore()
      store.set(configAtom, config)
      setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
      renderWithProviders(<SelectionToolbar />, store)

      expect(screen.queryByRole("button", { name: "action.translation" })).toBeNull()

      const shortcutCallback = () => pressShortcut()

      await act(async () => {
        shortcutCallback()
        await Promise.resolve()
      })

      await waitFor(() => {
        expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
      })

      expect(screen.getByTestId("translation-result").textContent).toBe(
        "Toolbar disabled shortcut result",
      )
    },
  )

  it("ignores the selection translation shortcut when no selection is available", async () => {
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    renderWithProviders(<TranslateButton />, store)

    let event!: KeyboardEvent

    act(() => {
      event = pressShortcut()
    })

    expect(translateTextCoreMock).not.toHaveBeenCalled()
    expect(toastAddMock).not.toHaveBeenCalled()
    // The page gets the key as if there were no shortcut on it.
    expect(event.defaultPrevented).toBe(false)
  })

  it.each([
    ["Translate", (config: Config) => (config.selectionToolbar.features.translate.enabled = false)],
    ["the whole toolbar", (config: Config) => (config.selectionToolbar.enabled = false)],
  ])(
    "leaves the selection translation key to the page while %s is turned off",
    async (_, turnOff) => {
      const paragraph = document.createElement("p")
      paragraph.textContent = "Selected text inside a paragraph."
      document.body.appendChild(paragraph)

      const config = cloneConfig(DEFAULT_CONFIG)
      turnOff(config)
      const store = createStore()
      store.set(configAtom, config)
      setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
      renderWithProviders(<TranslateButton />, store)

      let event!: KeyboardEvent
      act(() => {
        event = pressShortcut()
      })
      await act(() => Promise.resolve())

      expect(event.defaultPrevented).toBe(false)
      expect(translateTextCoreMock).not.toHaveBeenCalled()
    },
  )

  it("binds no key for an empty or invalid selection translation shortcut", () => {
    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const emptyShortcutConfig = cloneConfig(DEFAULT_CONFIG)
    emptyShortcutConfig.selectionToolbar.features.translate.shortcut = ""
    const emptyStore = createStore()
    emptyStore.set(configAtom, emptyShortcutConfig)
    setSelectionState(emptyStore, { text: "Selected text", range: createRangeFor(paragraph) })
    const emptyView = renderWithProviders(<TranslateButton />, emptyStore)
    expect(pressShortcutInAct("Alt+T").defaultPrevented).toBe(false)
    emptyView.unmount()

    cleanup()

    const invalidShortcutConfig = cloneConfig(DEFAULT_CONFIG)
    invalidShortcutConfig.selectionToolbar.features.translate.shortcut = "T"
    const invalidStore = createStore()
    invalidStore.set(configAtom, invalidShortcutConfig)
    setSelectionState(invalidStore, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<TranslateButton />, invalidStore)

    expect(pressShortcutInAct("T").defaultPrevented).toBe(false)
    expect(translateTextCoreMock).not.toHaveBeenCalled()
  })

  it("reads a popover opened by its shortcut aloud as the toolbar's selection while it is the same text", async () => {
    translateTextCoreMock.mockResolvedValue("knus")
    const paragraph = document.createElement("p")
    paragraph.textContent = "gezellig"
    document.body.appendChild(paragraph)
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { range: createRangeFor(paragraph) })
    const recorded = store.get(selectionSessionAtom)!
    // Still selected when the key is pressed: the shortcut reads it anew.
    mockWindowSelection(createRangeFor(paragraph))
    renderWithProviders(<TranslateButton />, store)

    await act(async () => {
      pressShortcut()
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-read-aloud-key").textContent).toBe(
        `selection:${recorded.id}`,
      )
    })
  })

  it("positions shortcut selection translation near the selected range", async () => {
    translateTextCoreMock.mockResolvedValue("Range anchor result")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<TranslateButton />, store)

    const restoreCreateRange = mockLiveRangeRects([
      createRect({
        bottom: 82,
        height: 20,
        left: 120,
        right: 260,
        top: 62,
        width: 140,
      }),
    ])

    try {
      const shortcutCallback = () => pressShortcut()

      await act(async () => {
        shortcutCallback()
        await Promise.resolve()
      })
    } finally {
      restoreCreateRange()
    }

    await waitFor(() => {
      expect(screen.getByTestId("selection-popover-content")).toBeInTheDocument()
    })

    const content = screen.getByTestId("selection-popover-content")
    expect(content).toHaveAttribute("data-anchor-x", "260")
    expect(content).toHaveAttribute("data-anchor-y", "82")
  })

  it("falls back to the viewport center when shortcut range anchoring fails", async () => {
    translateTextCoreMock.mockResolvedValue("Viewport center result")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<TranslateButton />, store)

    act(() => {
      document.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          clientX: 321,
          clientY: 123,
        }),
      )
    })

    const restoreCreateRange = mockLiveRangeRects([])

    try {
      const shortcutCallback = () => pressShortcut()

      await act(async () => {
        shortcutCallback()
        await Promise.resolve()
      })
    } finally {
      restoreCreateRange()
    }

    await waitFor(() => {
      expect(screen.getByTestId("selection-popover-content")).toBeInTheDocument()
    })

    const content = screen.getByTestId("selection-popover-content")
    expect(content).toHaveAttribute("data-anchor-x", String(window.innerWidth / 2))
    expect(content).toHaveAttribute("data-anchor-y", String(window.innerHeight / 2))
  })

  it("reuses a pinned translation popover in place when translating a new selection from the toolbar", async () => {
    const firstRun = createDeferredPromise<string>()
    const secondRun = createDeferredPromise<string>()
    translateTextCoreMock
      .mockReturnValueOnce(firstRun.promise)
      .mockReturnValueOnce(secondRun.promise)
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "First selection" })
    renderWithProviders(<TranslateButton />, store)

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    await act(async () => {
      firstRun.resolve("first translation")
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-result").textContent).toBe("first translation")
    })

    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))

    const content = screen.getByTestId("selection-popover-content")

    act(() => {
      setSelectionState(store, { text: "Second selection" })
    })

    fireEvent.click(screen.getByRole("button", { name: "action.translation" }))

    expect(screen.getByTestId("selection-popover-content")).toBe(content)
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(screen.getByTestId("translation-selection").textContent).toBe("Second selection")
    expect(screen.getByTestId("translation-result").textContent).toBe("")

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })
    expect(translateTextCoreMock.mock.calls[1]?.[0]).toMatchObject({
      text: "Second selection",
    })

    await act(async () => {
      secondRun.resolve("second translation")
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-result").textContent).toBe("second translation")
    })
  })

  it("reuses a pinned translation popover in place from the context menu without moving it", async () => {
    const firstRun = createDeferredPromise<string>()
    const secondRun = createDeferredPromise<string>()
    translateTextCoreMock
      .mockReturnValueOnce(firstRun.promise)
      .mockReturnValueOnce(secondRun.promise)
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<TranslateButton />, store)

    act(() => {
      paragraph.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          button: 2,
          clientX: 140,
          clientY: 180,
        }),
      )
    })

    await act(async () => {
      getRegisteredMessageHandler("openSelectionTranslationFromContextMenu")({
        data: { selectionText: "Selected text" },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    await act(async () => {
      firstRun.resolve("first translation")
      await Promise.resolve()
    })

    const content = screen.getByTestId("selection-popover-content")
    const anchorX = content.getAttribute("data-anchor-x")
    const anchorY = content.getAttribute("data-anchor-y")

    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))

    act(() => {
      setSelectionState(store, {
        text: "inside a paragraph",
        range: createRangeFor(paragraph),
      })
    })

    act(() => {
      paragraph.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          button: 2,
          clientX: 400,
          clientY: 320,
        }),
      )
    })

    await act(async () => {
      getRegisteredMessageHandler("openSelectionTranslationFromContextMenu")({
        data: { selectionText: "inside a paragraph" },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })

    expect(screen.getByTestId("selection-popover-content")).toBe(content)
    expect(content.getAttribute("data-anchor-x")).toBe(anchorX)
    expect(content.getAttribute("data-anchor-y")).toBe(anchorY)
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(screen.getByTestId("translation-selection").textContent).toBe("inside a paragraph")

    await act(async () => {
      secondRun.resolve("second translation")
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-result").textContent).toBe("second translation")
    })
  })

  it("reuses a pinned translation popover in place from the shortcut", async () => {
    const firstRun = createDeferredPromise<string>()
    const secondRun = createDeferredPromise<string>()
    translateTextCoreMock
      .mockReturnValueOnce(firstRun.promise)
      .mockReturnValueOnce(secondRun.promise)
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<TranslateButton />, store)

    await act(async () => {
      pressShortcut()
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    await act(async () => {
      firstRun.resolve("first translation")
      await Promise.resolve()
    })

    const content = screen.getByTestId("selection-popover-content")

    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))

    act(() => {
      setSelectionState(store, {
        text: "inside a paragraph",
        range: createRangeFor(paragraph),
      })
    })

    await act(async () => {
      pressShortcut()
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })

    expect(screen.getByTestId("selection-popover-content")).toBe(content)
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(screen.getByTestId("translation-selection").textContent).toBe("inside a paragraph")

    await act(async () => {
      secondRun.resolve("second translation")
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-result").textContent).toBe("second translation")
    })
  })

  it("reruns the translation when a pinned popover is retriggered with the same selection", async () => {
    translateTextCoreMock.mockResolvedValue("same selection translation")
    getOrCreateWebPageContextMock.mockResolvedValue(null)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<TranslateButton />, store)

    const shortcutCallback = () => pressShortcut()

    await act(async () => {
      shortcutCallback()
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(1)
    })

    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))

    await act(async () => {
      shortcutCallback()
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(translateTextCoreMock).toHaveBeenCalledTimes(2)
    })

    await waitFor(() => {
      expect(screen.getByTestId("translation-result").textContent).toBe(
        "same selection translation",
      )
    })
  })

  it("reuses a pinned custom action popover in place for a new selection", async () => {
    const firstRun = createDeferredPromise<BackgroundStructuredObjectStreamSnapshot>()
    const secondRun = createDeferredPromise<BackgroundStructuredObjectStreamSnapshot>()
    streamBackgroundStructuredObjectMock
      .mockReturnValueOnce(firstRun.promise)
      .mockReturnValueOnce(secondRun.promise)
    const lookups: unknown[] = []
    const stopListening = onSelectionLookup((session) => {
      lookups.push(session)
    })

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const action = DEFAULT_DICTIONARY_ACTION

    act(() => {
      paragraph.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          button: 2,
          clientX: 140,
          clientY: 180,
        }),
      )
    })

    await act(async () => {
      getRegisteredMessageHandler("openSelectionCustomActionFromContextMenu")({
        data: { actionId: action.id, selectionText: "Selected text" },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
    })
    expect(streamBackgroundStructuredObjectMock.mock.calls[0]?.[0]).toMatchObject({
      providerId: "read-frog-ai:claude-haiku-5-5",
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    })

    await act(async () => {
      firstRun.resolve(createStructuredObjectSnapshot({ summary: "First result" }))
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByText('{"summary":"First result"}')).toBeInTheDocument()
    })

    const content = screen.getByTestId("selection-popover-content")

    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))

    act(() => {
      setSelectionState(store, {
        text: "inside a paragraph",
        range: createRangeFor(paragraph),
      })
    })

    await act(async () => {
      getRegisteredMessageHandler("openSelectionCustomActionFromContextMenu")({
        data: { actionId: action.id, selectionText: "inside a paragraph" },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(2)
    })
    expect(streamBackgroundStructuredObjectMock.mock.calls[1]?.[0].requestId).not.toBe(
      streamBackgroundStructuredObjectMock.mock.calls[0]?.[0].requestId,
    )

    expect(screen.getByTestId("selection-popover-content")).toBe(content)
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(screen.queryByText('{"summary":"First result"}')).not.toBeInTheDocument()

    await act(async () => {
      secondRun.resolve(createStructuredObjectSnapshot({ summary: "Second result" }))
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByText('{"summary":"Second result"}')).toBeInTheDocument()
    })
    // Each run was a lookup, the pinned card's too.
    expect(lookups).toHaveLength(2)
    stopListening()
  })

  it("opens a custom action from the context menu with the captured selection session", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "Context menu result" }),
    )

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const action = DEFAULT_DICTIONARY_ACTION

    act(() => {
      paragraph.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          button: 2,
          clientX: 140,
          clientY: 180,
        }),
      )
    })

    const handler = getRegisteredMessageHandler("openSelectionCustomActionFromContextMenu")

    await act(async () => {
      handler({
        data: {
          actionId: action.id,
          selectionText: "Selected text",
        },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
    })

    await waitFor(() => {
      expect(screen.getByText('{"summary":"Context menu result"}')).toBeInTheDocument()
    })

    expect(screen.getByTestId("footer-paragraphs").textContent).toContain(
      "Selected text inside a paragraph.",
    )
    expect(toastAddMock).not.toHaveBeenCalled()

    const { sendMessage } = await import("@/utils/message")
    expect(vi.mocked(sendMessage)).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      expect.objectContaining({
        feature: "custom_ai_action",
        surface: "context_menu",
        outcome: "success",
        action_id: action.id,
        action_name: action.name,
      }),
    )
  })

  it("runs a context-menu action opened in an ebook section on the relayed selection", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "Ebook result" }),
    )
    const paragraph = document.createElement("p")
    paragraph.textContent = "Reader page header."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Reader page header.", range: createRangeFor(paragraph) })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    // A right-click on this frame's own text, a moment before the book selection.
    act(() => {
      paragraph.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 40, clientY: 20 }),
      )
    })
    act(() => {
      setRelayedEbookSelection(store)
    })

    await act(async () => {
      getRegisteredMessageHandler("openSelectionCustomActionFromContextMenu")({
        data: {
          actionId: DEFAULT_DICTIONARY_ACTION.id,
          selectionText: "punched",
          fromEbookSection: true,
        },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
    })

    const content = screen.getByTestId("selection-popover-content")
    expect(content).toHaveAttribute("data-anchor-x", "240")
    expect(content).toHaveAttribute("data-anchor-y", "138")
    expect(screen.getByTestId("footer-paragraphs").textContent).toContain("My mom punched me.")
    expect(toastAddMock).not.toHaveBeenCalled()
  })

  it("runs a context-menu action opened in an ebook section on the menu's text when the relay is stale", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "Ebook result" }),
    )

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setRelayedEbookSelection(store)
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    // Extended past "punched" with the keyboard, which the reader does not relay.
    await act(async () => {
      getRegisteredMessageHandler("openSelectionCustomActionFromContextMenu")({
        data: {
          actionId: DEFAULT_DICTIONARY_ACTION.id,
          selectionText: "punched me in the face",
          fromEbookSection: true,
        },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
    })

    expect(screen.getByTestId("footer-paragraphs").textContent).toBe("punched me in the face")
    expect(toastAddMock).not.toHaveBeenCalled()
  })

  it("carries the note origin recorded with the selection into the custom action request", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "Context menu result" }),
    )
    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    const selection = {
      text: "Selected text",
      ranges: [createRangeSnapshot(createRangeFor(paragraph))],
    }
    const noteOrigin = {
      kind: "ebook",
      ebookId: "55555555-5555-4555-8555-555555555555",
      cfi: "epubcfi(/6/2)",
    } as const
    store.set(setSelectionStateAtom, {
      selection,
      context: buildContextSnapshot(selection),
      noteOrigin,
    })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    act(() => {
      paragraph.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 140, clientY: 180 }),
      )
    })
    await act(async () => {
      getRegisteredMessageHandler("openSelectionCustomActionFromContextMenu")({
        data: { actionId: DEFAULT_DICTIONARY_ACTION.id, selectionText: "Selected text" },
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(store.get(customActionRequestAtom)?.noteOrigin).toEqual(noteOrigin)
    })
  })

  it("opens a custom action from its shortcut and tracks the shortcut surface", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "Shortcut result" }),
    )

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const action = DEFAULT_DICTIONARY_ACTION
    let event!: KeyboardEvent

    await act(async () => {
      event = pressShortcut("Alt+Shift+D")
      await Promise.resolve()
    })

    expect(event.defaultPrevented).toBe(true)
    await waitFor(() => {
      expect(screen.getByText('{"summary":"Shortcut result"}')).toBeInTheDocument()
    })

    const { sendMessage } = await import("@/utils/message")
    expect(vi.mocked(sendMessage)).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      expect.objectContaining({
        feature: "custom_ai_action",
        surface: "shortcut",
        outcome: "success",
        action_id: action.id,
      }),
    )
  })

  it("reads a card opened by its shortcut aloud as the toolbar's selection while it is the same text", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "knus" }),
    )
    const paragraph = document.createElement("p")
    paragraph.textContent = "gezellig"
    document.body.appendChild(paragraph)
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { range: createRangeFor(paragraph) })
    const recorded = store.get(selectionSessionAtom)!
    mockWindowSelection(createRangeFor(paragraph))
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    await act(async () => {
      pressShortcut("Alt+Shift+D")
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(store.get(customActionRequestAtom)?.readAloud.key).toBe(`selection:${recorded.id}`)
    })
  })

  it("claims a key it runs ahead of the page's own handlers", () => {
    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)
    const pageHandler = vi.fn<(event: KeyboardEvent) => void>()
    document.addEventListener("keydown", pageHandler)
    document.body.addEventListener("keydown", pageHandler)

    try {
      const store = createStore()
      store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
      setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
      renderWithProviders(<SelectionToolbarPinnedItems />, store)

      expect(pressShortcutInAct("Alt+Shift+D").defaultPrevented).toBe(true)
      expect(pageHandler).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener("keydown", pageHandler)
      document.body.removeEventListener("keydown", pageHandler)
    }
  })

  it("acts on the selection the key is pressed on, made or changed with the keyboard", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "Keyboard selection result" }),
    )
    const recorded = document.createElement("p")
    recorded.textContent = "Text selected with the mouse earlier."
    const live = document.createElement("p")
    live.textContent = "Text selected with Shift and the arrow keys."
    document.body.append(recorded, live)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    // The toolbar recorded a mouse selection; the keyboard has since moved it.
    setSelectionState(store, {
      text: "Text selected with the mouse earlier.",
      range: createRangeFor(recorded),
    })
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(createRangeFor(live))
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    try {
      expect(pressShortcutInAct("Alt+Shift+D").defaultPrevented).toBe(true)
      await waitFor(() => {
        expect(screen.getByText('{"summary":"Keyboard selection result"}')).toBeInTheDocument()
      })
      const paragraphs = screen.getByTestId("footer-paragraphs").textContent
      expect(paragraphs).toContain("Text selected with Shift and the arrow keys.")
      expect(paragraphs).not.toContain("Text selected with the mouse earlier.")
    } finally {
      selection.removeAllRanges()
    }
  })

  it("leaves a custom action's key to the page when nothing is selected", async () => {
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    let event!: KeyboardEvent

    act(() => {
      event = pressShortcut("Alt+Shift+D")
    })

    expect(event.defaultPrevented).toBe(false)
    expect(streamBackgroundStructuredObjectMock).not.toHaveBeenCalled()
    expect(toastAddMock).not.toHaveBeenCalled()
  })

  it("binds keys only for the enabled actions that have one", async () => {
    const config = cloneConfig(DEFAULT_CONFIG)
    config.selectionToolbar.builtInActions.dictionary.enabled = false
    const { shortcut: _shortcut, ...withoutKey } = DEFAULT_DICTIONARY_ACTION
    config.selectionToolbar.customActions = [
      { ...withoutKey, id: "custom-with-key", name: "With key", shortcut: "Alt+Shift+K" },
      { ...withoutKey, id: "custom-without-key", name: "Without key" },
    ]
    await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    try {
      const store = createStore()
      store.set(configAtom, config)
      setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
      renderWithProviders(<SelectionToolbarPinnedItems />, store)

      // Dictionary is off, so its key is the page's.
      expect(pressShortcutInAct("Alt+Shift+D").defaultPrevented).toBe(false)
      expect(pressShortcutInAct("Alt+Shift+K").defaultPrevented).toBe(true)
      expect(pressShortcutInAct("Alt+Shift+G").defaultPrevented).toBe(true)
    } finally {
      await fakeBrowser.storage.local.remove(CONFIG_STORAGE_KEY)
    }
  })

  it("renders a custom action footer tool button that opens the action options", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "done" }),
    )

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const action = DEFAULT_DICTIONARY_ACTION

    fireEvent.click(screen.getByRole("button", { name: action.name }))

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
    })

    const customizeButton = screen.getByRole("button", { name: "action.customizeCustomAction" })

    expect(customizeButton).toHaveClass("size-7")

    const { sendMessage } = await import("@/utils/message")
    vi.mocked(sendMessage).mockClear()

    fireEvent.click(customizeButton)

    expect(vi.mocked(sendMessage)).toHaveBeenCalledWith("openOptionsPage", {
      route: `/custom-actions?actionId=${encodeURIComponent(action.id)}`,
    })
  })

  it("renders the custom action tooltip as non-interactive and closes it on hover leave", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "done" }),
    )

    const actionName = DEFAULT_DICTIONARY_ACTION.name

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text" })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const trigger = screen.getByRole("button", { name: actionName })
    await openTooltip(trigger)

    const tooltip = document.querySelector("[data-slot='tooltip-content']")
    expect(tooltip).toHaveTextContent(actionName)
    expect(tooltip).toHaveClass("pointer-events-none")

    fireEvent.mouseLeave(trigger)
    fireEvent.blur(trigger)
    await waitFor(() => {
      expect(document.querySelector("[data-slot='tooltip-content']")).toBeNull()
    })
  })

  it("shows a toast when a custom action context menu request cannot recover a selection snapshot", async () => {
    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const action = DEFAULT_DICTIONARY_ACTION

    const handler = getRegisteredMessageHandler("openSelectionCustomActionFromContextMenu")

    act(() => {
      handler({
        data: {
          actionId: action.id,
          selectionText: "Missing selection",
        },
      })
    })

    expect(toastAddMock).toHaveBeenCalledWith({
      type: "error",
      title: "options.selectionToolbar.errors.missingSelection",
    })
    expect(streamBackgroundStructuredObjectMock).not.toHaveBeenCalled()

    const { sendMessage } = await import("@/utils/message")
    expect(vi.mocked(sendMessage)).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      expect.objectContaining({
        feature: "custom_ai_action",
        surface: "context_menu",
        outcome: "failure",
        action_id: action.id,
        action_name: action.name,
      }),
    )
  })

  it("does not rerun custom action requests on passive config refresh, but reruns when request values change", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "done" }),
    )

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const actionName = DEFAULT_DICTIONARY_ACTION.name

    fireEvent.click(screen.getByRole("button", { name: actionName }))

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
    })

    act(() => {
      store.set(configAtom, cloneConfig(store.get(configAtom)))
    })

    await act(async () => {
      await Promise.resolve()
    })

    expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)

    const updatedConfig = cloneConfig(store.get(configAtom))
    const currentProviderId = updatedConfig.selectionToolbar.builtInActions.dictionary.providerId
    const nextProviderId = findAlternateLLMProviderId(updatedConfig, currentProviderId)
    if (!nextProviderId) {
      throw new Error("No alternate LLM provider available for custom action test")
    }
    updatedConfig.selectionToolbar.builtInActions.dictionary = {
      ...updatedConfig.selectionToolbar.builtInActions.dictionary,
      providerId: nextProviderId,
    }

    act(() => {
      store.set(configAtom, updatedConfig)
    })

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(2)
    })
  })

  it("does not rerun a custom action when only its layout changes", async () => {
    streamBackgroundStructuredObjectMock.mockResolvedValue(
      createStructuredObjectSnapshot({ summary: "done" }),
    )

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const action = {
      ...structuredClone(DEFAULT_DICTIONARY_ACTION),
      id: "layout-action",
      name: "Layout Action",
      layout: "<p>first layout</p>",
    }
    const config = cloneConfig(DEFAULT_CONFIG)
    config.selectionToolbar.customActions = [action]
    // The layout editor saves through storage, which the content script's
    // config atom follows; seed it too so the mount-time refresh keeps the action.
    await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })

    try {
      const store = createStore()
      store.set(configAtom, cloneConfig(config))
      setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
      renderWithProviders(<SelectionToolbarPinnedItems />, store)

      fireEvent.click(await screen.findByRole("button", { name: action.name }))

      await waitFor(() => {
        expect(screen.getByText('{"summary":"done"}')).toBeInTheDocument()
      })
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId("custom-action-layout")).toHaveAttribute(
        "data-layout-source",
        "<p>first layout</p>",
      )

      const updatedConfig = cloneConfig(config)
      updatedConfig.selectionToolbar.customActions = [{ ...action, layout: "<p>second layout</p>" }]
      await act(async () => {
        await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: updatedConfig })
      })

      await waitFor(() => {
        expect(screen.getByTestId("custom-action-layout")).toHaveAttribute(
          "data-layout-source",
          "<p>second layout</p>",
        )
      })

      await act(async () => {
        await Promise.resolve()
      })

      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
      expect(screen.getByText('{"summary":"done"}')).toBeInTheDocument()
    } finally {
      await fakeBrowser.storage.local.remove(CONFIG_STORAGE_KEY)
    }
  })

  it("keeps a pending custom action request alive across a passive config refresh", async () => {
    const pendingRun = createDeferredPromise<BackgroundStructuredObjectStreamSnapshot>()
    const signals: AbortSignal[] = []

    streamBackgroundStructuredObjectMock.mockImplementationOnce(
      (_payload, options: { signal?: AbortSignal }) => {
        signals.push(options.signal as AbortSignal)
        return pendingRun.promise
      },
    )

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const actionName = DEFAULT_DICTIONARY_ACTION.name

    fireEvent.click(screen.getByRole("button", { name: actionName }))

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
    })

    act(() => {
      store.set(configAtom, cloneConfig(store.get(configAtom)))
    })

    await act(async () => {
      await Promise.resolve()
    })

    expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
    expect(signals[0]?.aborted).toBe(false)

    await act(async () => {
      pendingRun.resolve(createStructuredObjectSnapshot({ summary: "still alive" }))
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByText('{"summary":"still alive"}')).toBeInTheDocument()
    })
  })

  it("reruns custom action requests from the footer and aborts the previous run", async () => {
    const firstRun = createDeferredPromise<BackgroundStructuredObjectStreamSnapshot>()
    const secondRun = createDeferredPromise<BackgroundStructuredObjectStreamSnapshot>()
    const signals: AbortSignal[] = []

    streamBackgroundStructuredObjectMock
      .mockImplementationOnce((_payload, options: { signal?: AbortSignal }) => {
        signals.push(options.signal as AbortSignal)
        options.signal?.addEventListener("abort", () => {
          firstRun.reject(new DOMException("aborted", "AbortError"))
        })
        return firstRun.promise
      })
      .mockImplementationOnce((_payload, options: { signal?: AbortSignal }) => {
        signals.push(options.signal as AbortSignal)
        return secondRun.promise
      })

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const actionName = DEFAULT_DICTIONARY_ACTION.name

    fireEvent.click(screen.getByRole("button", { name: actionName }))

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
    })

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(2)
    })

    expect(signals[0]?.aborted).toBe(true)

    await act(async () => {
      secondRun.resolve(createStructuredObjectSnapshot({ summary: "fresh" }))
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByText('{"summary":"fresh"}')).toBeInTheDocument()
    })
  })

  it("switches a custom action provider from the footer without aborting the replacement request", async () => {
    const firstRun = createDeferredPromise<BackgroundStructuredObjectStreamSnapshot>()
    const secondRun = createDeferredPromise<BackgroundStructuredObjectStreamSnapshot>()
    const signals: AbortSignal[] = []

    streamBackgroundStructuredObjectMock
      .mockImplementationOnce((_payload, options: { signal?: AbortSignal }) => {
        signals.push(options.signal as AbortSignal)
        options.signal?.addEventListener("abort", () => {
          firstRun.reject(new DOMException("aborted", "AbortError"))
        })
        return firstRun.promise
      })
      .mockImplementationOnce((_payload, options: { signal?: AbortSignal }) => {
        signals.push(options.signal as AbortSignal)
        return secondRun.promise
      })

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, await withSidePanel(false))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const action = DEFAULT_DICTIONARY_ACTION
    const nextProviderId = findAlternateLLMProviderId(store.get(configAtom), action.providerId)
    if (!nextProviderId) {
      throw new Error("No alternate LLM provider available for custom action provider switch test")
    }

    fireEvent.click(screen.getByRole("button", { name: action.name }))

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(1)
    })

    fireEvent.click(screen.getByRole("button", { name: "Change provider" }))

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(2)
    })

    expect(streamBackgroundStructuredObjectMock.mock.calls[1]?.[0]).toMatchObject({
      providerId: nextProviderId,
    })
    expect(signals[0]?.aborted).toBe(true)

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(signals[1]?.aborted).toBe(false)

    await act(async () => {
      secondRun.resolve(createStructuredObjectSnapshot({ summary: "provider switched" }))
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByText('{"summary":"provider switched"}')).toBeInTheDocument()
    })
    expect(screen.queryByRole("alert")).toBeNull()
    expect(store.get(configAtom).selectionToolbar.builtInActions.dictionary.providerId).toBe(
      nextProviderId,
    )
  })

  it("shows a precheck alert when a custom action has no selected text", async () => {
    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "   ", range: createRangeFor(paragraph) })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const actionName = DEFAULT_DICTIONARY_ACTION.name

    fireEvent.click(screen.getByRole("button", { name: actionName }))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("options.selectionToolbar.errors.customActionFailed")
    expect(alert).toHaveTextContent("options.selectionToolbar.errors.missingSelection")
    expect(streamBackgroundStructuredObjectMock).not.toHaveBeenCalled()

    const { sendMessage } = await import("@/utils/message")
    expect(vi.mocked(sendMessage)).toHaveBeenCalledWith(
      "trackFeatureUsedEvent",
      expect.objectContaining({
        feature: "custom_ai_action",
        surface: "selection_toolbar",
        outcome: "failure",
        action_id: DEFAULT_DICTIONARY_ACTION.id,
        action_name: DEFAULT_DICTIONARY_ACTION.name,
      }),
    )
  })

  it("renders custom action errors inline and clears them after a successful rerun", async () => {
    streamBackgroundStructuredObjectMock
      .mockRejectedValueOnce(new Error("Structured output failed"))
      .mockResolvedValueOnce(createStructuredObjectSnapshot({ summary: "fresh" }))

    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected text inside a paragraph."
    document.body.appendChild(paragraph)

    const store = createStore()
    store.set(configAtom, cloneConfig(DEFAULT_CONFIG))
    setSelectionState(store, { text: "Selected text", range: createRangeFor(paragraph) })
    renderWithProviders(<SelectionToolbarPinnedItems />, store)

    const actionName = DEFAULT_DICTIONARY_ACTION.name

    fireEvent.click(screen.getByRole("button", { name: actionName }))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("options.selectionToolbar.errors.customActionFailed")
    expect(alert).toHaveTextContent("Structured output failed")

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }))

    await waitFor(() => {
      expect(streamBackgroundStructuredObjectMock).toHaveBeenCalledTimes(2)
    })

    await waitFor(() => {
      expect(screen.getByText('{"summary":"fresh"}')).toBeInTheDocument()
    })
    expect(screen.queryByRole("alert")).toBeNull()
  })
})
