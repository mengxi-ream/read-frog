// @vitest-environment jsdom
import type { MockInstance } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"
import * as React from "react"
import { createPortal } from "react-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { IN_PAGE_PANEL_WIDTH_VAR } from "@/utils/in-page-panel"
import { SelectionPopover } from ".."

let latestRndProps: Record<string, any> | null = null
const updatePositionSpy = vi.fn<(...args: any[]) => any>()
const updateSizeSpy = vi.fn<(...args: any[]) => any>()
const onOpenChangeSpy = vi.fn<(...args: any[]) => any>()
let rafCallbacks = new Map<number, FrameRequestCallback>()
let nextRafId = 1
let mockRndOffset = { left: 0, top: 0 }
// The page's CSS zoom: the mock lays the popover out at its position and size,
// and reports its on-screen rect that many times larger, as a browser does.
let mockPageZoom = 1
let mockRndRect = {
  x: 120,
  y: 140,
  left: 120,
  top: 140,
  right: 620,
  bottom: 360,
  width: 500,
  height: 220,
}

function updateMockRect(rect: Partial<DOMRect>) {
  const left = rect.left ?? rect.x ?? mockRndRect.left
  const top = rect.top ?? rect.y ?? mockRndRect.top
  const width = rect.width ?? mockRndRect.width
  const height = rect.height ?? mockRndRect.height

  mockRndRect = {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  }
}

function mockScreenRect() {
  const { left, top, right, bottom, width, height } = mockRndRect
  const [l, t, r, b, w, h] = [left, top, right, bottom, width, height].map(
    (value) => value * mockPageZoom,
  )
  return { x: l, y: t, left: l, top: t, right: r, bottom: b, width: w, height: h }
}

function zoomPage(zoom: number) {
  mockPageZoom = zoom
  Object.defineProperty(document.body, "currentCSSZoom", { configurable: true, get: () => zoom })
}

function flushRaf() {
  act(() => {
    const callbacks = [...rafCallbacks.values()]
    rafCallbacks.clear()
    callbacks.forEach((callback) => callback(0))
  })
}

vi.mock("react-rnd", async () => {
  const ReactModule = await import("react")

  function MockRnd({ ref, ...props }: any) {
    // oxlint-disable-next-line react/globals -- test double captures the latest props so assertions can read them
    latestRndProps = props
    const elementRef = ReactModule.useRef<HTMLDivElement>(null)
    const appliedDefaultRef = ReactModule.useRef(false)

    ReactModule.useImperativeHandle(
      ref,
      () => ({
        updatePosition: (position: { x: number; y: number }) => {
          updatePositionSpy(position)
          updateMockRect({
            left: position.x + mockRndOffset.left,
            top: position.y + mockRndOffset.top,
          })
        },
        updateSize: (size: { width: number; height: number }) => {
          updateSizeSpy(size)
          updateMockRect({ width: size.width, height: size.height })
        },
        getSelfElement: () => elementRef.current,
      }),
      [],
    )

    ReactModule.useLayoutEffect(() => {
      if (!elementRef.current) {
        return
      }

      if (props.position) {
        updateMockRect({ left: props.position.x, top: props.position.y })
      } else if (!appliedDefaultRef.current && props.default) {
        appliedDefaultRef.current = true
        updateMockRect({
          left: props.default.x,
          top: props.default.y,
          width: typeof props.default.width === "number" ? props.default.width : undefined,
        })
      }

      Object.defineProperty(elementRef.current, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
          ...mockScreenRect(),
          toJSON: () => ({}),
        }),
      })
      Object.defineProperty(elementRef.current, "offsetWidth", {
        configurable: true,
        get: () => mockRndRect.width,
      })
      Object.defineProperty(elementRef.current, "offsetHeight", {
        configurable: true,
        get: () => mockRndRect.height,
      })
    })

    return (
      <div
        ref={elementRef}
        data-testid="mock-rnd"
        className={props.className}
        style={{
          width: "auto",
          height: "auto",
          display: "inline-block",
          position: "absolute",
          top: 0,
          left: 0,
          ...props.style,
        }}
        onWheel={props.onWheel}
        onPointerDown={props.onPointerDown}
      >
        {props.children}
        <div className={props.resizeHandleWrapperClass}>
          <div data-testid="mock-resize-handle" />
        </div>
      </div>
    )
  }

  MockRnd.displayName = "MockRnd"

  return { Rnd: MockRnd }
})

let resizeObservers: MockResizeObserver[] = []

class MockResizeObserver {
  callback: ResizeObserverCallback
  observe = vi.fn<(...args: any[]) => any>()
  disconnect = vi.fn<(...args: any[]) => any>()

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    resizeObservers.push(this)
  }
}

function triggerResizeObserver() {
  act(() => {
    resizeObservers.forEach((observer) =>
      observer.callback([], observer as unknown as ResizeObserver),
    )
  })
}

function mockRect(element: HTMLElement, rect: Partial<DOMRect>) {
  updateMockRect(rect)
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      ...mockScreenRect(),
      toJSON: () => ({}),
    }),
  })
  Object.defineProperty(element, "offsetWidth", {
    configurable: true,
    get: () => mockRndRect.width,
  })
  Object.defineProperty(element, "offsetHeight", {
    configurable: true,
    get: () => mockRndRect.height,
  })
}

function buildTriggerRect({
  left = 120,
  top = 140,
  width = 40,
  height = 32,
}: Partial<DOMRect> = {}) {
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect
}

// What the window sees when a press inside an iframe takes focus: its own
// blur, with the frame as the active element.
function blurWindowIntoIframe() {
  vi.spyOn(document, "activeElement", "get").mockReturnValue(document.createElement("iframe"))
  act(() => {
    window.dispatchEvent(new FocusEvent("blur"))
  })
}

function expectLatestPosition(position: { x: number; y: number }) {
  expect(latestRndProps?.position).toEqual(position)
  expect(mockRndRect.left).toBe(position.x)
  expect(mockRndRect.top).toBe(position.y)
}

function renderPopover({
  customTrigger = false,
  triggerLabel = "Open popover",
  title = "Test Popover",
  onOpenChange = onOpenChangeSpy,
  triggerRect = buildTriggerRect(),
  contentProps,
  rootProps,
}: {
  customTrigger?: boolean
  triggerLabel?: string
  title?: string
  onOpenChange?: typeof onOpenChangeSpy
  triggerRect?: DOMRect
  contentProps?: Partial<React.ComponentProps<typeof SelectionPopover.Content>>
  rootProps?: Partial<React.ComponentProps<typeof SelectionPopover.Root>>
} = {}) {
  render(
    <SelectionPopover.Root onOpenChange={onOpenChange} {...rootProps}>
      <SelectionPopover.Trigger
        render={
          customTrigger ? (
            <button data-testid="custom-trigger" className="custom-trigger" type="button" />
          ) : undefined
        }
      >
        {triggerLabel}
      </SelectionPopover.Trigger>
      <SelectionPopover.Content {...contentProps}>
        <SelectionPopover.Header className="border-b">
          <SelectionPopover.Title>{title}</SelectionPopover.Title>
          <div className="flex items-center gap-1">
            <SelectionPopover.Pin />
            <SelectionPopover.Close />
          </div>
        </SelectionPopover.Header>
        <SelectionPopover.Body>
          <div>Popover content</div>
        </SelectionPopover.Body>
      </SelectionPopover.Content>
    </SelectionPopover.Root>,
  )

  const trigger = screen.getByRole("button", { name: triggerLabel })
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(triggerRect)

  fireEvent.click(trigger)
  flushRaf()

  return {
    trigger,
    element: screen.getByTestId("mock-rnd"),
  }
}

function renderTwoPopovers() {
  const firstOnOpenChange = vi.fn<(...args: any[]) => any>()
  const secondOnOpenChange = vi.fn<(...args: any[]) => any>()

  render(
    <>
      <SelectionPopover.Root onOpenChange={firstOnOpenChange}>
        <SelectionPopover.Trigger>Open first popover</SelectionPopover.Trigger>
        <SelectionPopover.Content>
          <SelectionPopover.Header className="border-b">
            <SelectionPopover.Title>First Popover</SelectionPopover.Title>
            <div className="flex items-center gap-1">
              <SelectionPopover.Pin />
              <SelectionPopover.Close />
            </div>
          </SelectionPopover.Header>
          <SelectionPopover.Body>
            <div>First content</div>
          </SelectionPopover.Body>
        </SelectionPopover.Content>
      </SelectionPopover.Root>

      <SelectionPopover.Root onOpenChange={secondOnOpenChange}>
        <SelectionPopover.Trigger>Open second popover</SelectionPopover.Trigger>
        <SelectionPopover.Content>
          <SelectionPopover.Header className="border-b">
            <SelectionPopover.Title>Second Popover</SelectionPopover.Title>
            <div className="flex items-center gap-1">
              <SelectionPopover.Pin />
              <SelectionPopover.Close />
            </div>
          </SelectionPopover.Header>
          <SelectionPopover.Body>
            <div>Second content</div>
          </SelectionPopover.Body>
        </SelectionPopover.Content>
      </SelectionPopover.Root>
    </>,
  )

  const firstTrigger = screen.getByRole("button", { name: "Open first popover" })
  const secondTrigger = screen.getByRole("button", { name: "Open second popover" })

  vi.spyOn(firstTrigger, "getBoundingClientRect").mockReturnValue(
    buildTriggerRect({ left: 120, top: 140 }),
  )
  vi.spyOn(secondTrigger, "getBoundingClientRect").mockReturnValue(
    buildTriggerRect({ left: 320, top: 240 }),
  )

  return {
    firstOnOpenChange,
    secondOnOpenChange,
    firstTrigger,
    secondTrigger,
  }
}

function PortalledBoundary() {
  return createPortal(<div data-testid="portalled-boundary">Portalled boundary</div>, document.body)
}

function ReopenablePopoverHarness({
  onReuseRequestSpy,
}: {
  onReuseRequestSpy?: (details: { anchor: { x: number; y: number } | null }) => void
} = {}) {
  const [open, setOpen] = React.useState(false)
  const [sourceSelection, setSourceSelection] = React.useState("First selection")
  const [snapshotSelection, setSnapshotSelection] = React.useState<string | null>(null)
  const [sessionKey, setSessionKey] = React.useState(0)

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        setSnapshotSelection(sourceSelection)
        setSessionKey((prev) => prev + 1)
        setOpen(true)
        return
      }

      setSnapshotSelection(null)
      setOpen(false)
    },
    [sourceSelection],
  )

  const handleReuseRequest = React.useCallback(
    (details: { anchor: { x: number; y: number } | null }) => {
      onReuseRequestSpy?.(details)
      setSnapshotSelection(sourceSelection)
    },
    [onReuseRequestSpy, sourceSelection],
  )

  return (
    <div>
      <button type="button" onClick={() => setSourceSelection("Second selection")}>
        Switch selection
      </button>

      <SelectionPopover.Root
        open={open}
        onOpenChange={handleOpenChange}
        onReuseRequest={handleReuseRequest}
      >
        <SelectionPopover.Trigger>Open popover</SelectionPopover.Trigger>
        <SelectionPopover.Content key={sessionKey}>
          <SelectionPopover.Header className="border-b">
            <SelectionPopover.Title>Session Popover</SelectionPopover.Title>
            <div className="flex items-center gap-1">
              <SelectionPopover.Pin />
              <SelectionPopover.Close />
            </div>
          </SelectionPopover.Header>
          <SelectionPopover.Body>
            <div>{snapshotSelection ?? "empty"}</div>
          </SelectionPopover.Body>
        </SelectionPopover.Content>
      </SelectionPopover.Root>
    </div>
  )
}

function ControlledPinHarness({ onPinnedChange }: { onPinnedChange: (pinned: boolean) => void }) {
  const [pinned, setPinned] = React.useState(false)

  const handlePinnedChange = React.useCallback(
    (nextPinned: boolean) => {
      onPinnedChange(nextPinned)
      setPinned(nextPinned)
    },
    [onPinnedChange],
  )

  return (
    <SelectionPopover.Root
      pinned={pinned}
      onPinnedChange={handlePinnedChange}
      onOpenChange={onOpenChangeSpy}
    >
      <SelectionPopover.Trigger>Open popover</SelectionPopover.Trigger>
      <SelectionPopover.Content>
        <SelectionPopover.Header className="border-b">
          <SelectionPopover.Title>Controlled Pin Popover</SelectionPopover.Title>
          <div className="flex items-center gap-1">
            <SelectionPopover.Pin />
            <SelectionPopover.Close />
          </div>
        </SelectionPopover.Header>
        <SelectionPopover.Body>
          <div>Popover content</div>
        </SelectionPopover.Body>
      </SelectionPopover.Content>
    </SelectionPopover.Root>
  )
}

// A popover that stays open while its content remounts at a new anchor for each
// new word, as a difficult word's card does.
function RemountingContentHarness() {
  const [word, setWord] = React.useState({ key: 1, anchor: { x: 120, y: 140 } })

  return (
    <>
      <button type="button" onClick={() => setWord({ key: 2, anchor: { x: 700, y: 520 } })}>
        Next word
      </button>
      <SelectionPopover.Root open anchor={word.anchor}>
        <SelectionPopover.Content key={word.key}>
          <SelectionPopover.Header className="border-b">
            <SelectionPopover.Title>Word card</SelectionPopover.Title>
            <SelectionPopover.Pin />
          </SelectionPopover.Header>
          <SelectionPopover.Body>
            <div>{`Card for word ${word.key}`}</div>
          </SelectionPopover.Body>
        </SelectionPopover.Content>
      </SelectionPopover.Root>
    </>
  )
}

function ActionsPopoverHarness({
  actionsRef,
  onReuseRequest,
}: {
  actionsRef: React.RefObject<{
    requestOpen: (anchor?: { x: number; y: number } | null) => void
  } | null>
  onReuseRequest?: (details: { anchor: { x: number; y: number } | null }) => void
}) {
  return (
    <SelectionPopover.Root
      actionsRef={actionsRef}
      onReuseRequest={onReuseRequest}
      onOpenChange={onOpenChangeSpy}
    >
      <SelectionPopover.Content>
        <SelectionPopover.Header className="border-b">
          <SelectionPopover.Title>Actions Popover</SelectionPopover.Title>
          <div className="flex items-center gap-1">
            <SelectionPopover.Pin />
            <SelectionPopover.Close />
          </div>
        </SelectionPopover.Header>
        <SelectionPopover.Body>
          <div>Popover content</div>
        </SelectionPopover.Body>
      </SelectionPopover.Content>
    </SelectionPopover.Root>
  )
}

describe("selectionPopover", () => {
  const originalResizeObserver = globalThis.ResizeObserver
  const originalRequestAnimationFrame = window.requestAnimationFrame
  const originalCancelAnimationFrame = window.cancelAnimationFrame
  const originalInnerWidth = window.innerWidth
  const originalInnerHeight = window.innerHeight

  beforeEach(() => {
    latestRndProps = null
    onOpenChangeSpy.mockReset()
    rafCallbacks = new Map()
    nextRafId = 1
    mockRndOffset = { left: 0, top: 0 }
    mockPageZoom = 1
    resizeObservers = []
    updateMockRect({
      left: 120,
      top: 140,
      width: 500,
      height: 220,
    })
    updatePositionSpy.mockReset()
    updateSizeSpy.mockReset()

    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver
    window.requestAnimationFrame = vi.fn<(...args: any[]) => any>(
      (callback: FrameRequestCallback) => {
        const id = nextRafId++
        rafCallbacks.set(id, callback)
        return id
      },
    )
    window.cancelAnimationFrame = vi.fn<(...args: any[]) => any>((id: number) => {
      rafCallbacks.delete(id)
    })

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1200,
    })
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 900,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(document.body, "currentCSSZoom")
    globalThis.ResizeObserver = originalResizeObserver
    window.requestAnimationFrame = originalRequestAnimationFrame
    window.cancelAnimationFrame = originalCancelAnimationFrame
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    })
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: originalInnerHeight,
    })
  })

  it("configures react-rnd with drag handle and eight resize directions", () => {
    const { element } = renderPopover()
    mockRect(element, { left: 120, top: 140, width: 500, height: 220 })

    expect(screen.getByText("Test Popover")).toBeInTheDocument()
    expect(latestRndProps?.bounds).toBe("window")
    expect(latestRndProps?.scale).toBe(1)
    // Of the full-window overlay, so they stay the window on a zoomed page.
    expect(latestRndProps?.maxWidth).toBe("100%")
    expect(latestRndProps?.maxHeight).toBe("100%")
    expect(latestRndProps?.dragHandleClassName).toBe("rf-selection-popover-drag-handle")
    expect(latestRndProps?.enableResizing).toEqual({
      top: true,
      right: true,
      bottom: true,
      left: true,
      topRight: true,
      bottomRight: true,
      bottomLeft: true,
      topLeft: true,
    })
  })

  describe("pointer capture", () => {
    let setPointerCapture: MockInstance<Element["setPointerCapture"]>

    beforeEach(() => {
      // jsdom's own refuses every pointer but its mouse (id 1).
      setPointerCapture = vi
        .spyOn(Element.prototype, "setPointerCapture")
        .mockImplementation(() => {})
    })

    afterEach(() => {
      setPointerCapture.mockRestore()
    })

    it("captures the pointer when a drag starts on the header", () => {
      renderPopover()
      const title = screen.getByText("Test Popover")

      fireEvent.pointerDown(title, { button: 0, pointerId: 7 })

      expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(7)
      expect(setPointerCapture.mock.contexts).toEqual([
        title.closest(".rf-selection-popover-drag-handle"),
      ])
    })

    it("captures the pointer when a resize starts on an edge handle", () => {
      renderPopover()
      const handle = screen.getByTestId("mock-resize-handle")

      fireEvent.pointerDown(handle, { button: 0, pointerId: 7 })

      expect(latestRndProps?.resizeHandleWrapperClass).toBe("rf-selection-popover-resize-handles")
      expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(7)
      expect(setPointerCapture.mock.contexts).toEqual([handle])
    })

    it("leaves header buttons, the body, and non-primary buttons alone", () => {
      renderPopover()

      fireEvent.pointerDown(screen.getByRole("button", { name: "Pin popover" }), {
        button: 0,
        pointerId: 7,
      })
      fireEvent.pointerDown(screen.getByText("Popover content"), { button: 0, pointerId: 7 })
      fireEvent.pointerDown(screen.getByText("Test Popover"), { button: 2, pointerId: 7 })

      expect(setPointerCapture).not.toHaveBeenCalled()
    })
  })

  it("applies configured opacity on the popover surface instead of the viewport host", () => {
    const { element } = renderPopover()

    expect(element.parentElement?.style.opacity).toBe("")
    expect(element.style.opacity).toBe("var(--rf-selection-opacity, 1)")
  })

  it("keeps the body shrinkable so overflow can scroll after viewport changes", () => {
    const { element } = renderPopover()

    expect(element).toHaveStyle({ display: "flex" })
    expect(screen.getByText("Test Popover").parentElement?.parentElement).toHaveClass(
      "flex-1",
      "h-full",
      "min-h-0",
    )
    expect(screen.getByText("Popover content").parentElement).toHaveClass(
      "min-h-0",
      "flex-1",
      "overflow-y-auto",
    )
  })

  it("renders the popover inside a fixed viewport host so page scroll does not move it", () => {
    const { element } = renderPopover()
    const viewportHost = element.parentElement

    expect(viewportHost).toHaveClass("fixed", "inset-0", "pointer-events-none")
    expectLatestPosition({ x: 120, y: 140 })

    updatePositionSpy.mockReset()

    act(() => {
      window.dispatchEvent(new Event("scroll"))
    })

    expect(updatePositionSpy).not.toHaveBeenCalled()
    expectLatestPosition({ x: 120, y: 140 })
  })

  it("closes the popover when clicking outside", async () => {
    renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    const mouseDownEvent = new MouseEvent("mousedown", { bubbles: true })
    Object.defineProperty(mouseDownEvent, "composedPath", {
      value: () => [document.body, document, window],
    })
    const clickEvent = new MouseEvent("click", { bubbles: true })
    Object.defineProperty(clickEvent, "composedPath", {
      value: () => [document.body, document, window],
    })

    act(() => {
      document.body.dispatchEvent(mouseDownEvent)
      document.body.dispatchEvent(clickEvent)
    })

    expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false)
    expect(screen.queryByTestId("mock-rnd")).not.toBeInTheDocument()
  })

  it("keeps the popover open when the consumer cancels the outside press", async () => {
    const onOpenChangeRequest = vi.fn<
      NonNullable<React.ComponentProps<typeof SelectionPopover.Root>["onOpenChangeRequest"]>
    >((_open, eventDetails) => {
      if (eventDetails.reason === "outside-press") {
        eventDetails.cancel()
      }
    })
    renderPopover({ rootProps: { onOpenChangeRequest } })

    await act(async () => {
      await Promise.resolve()
    })

    const mouseDownEvent = new MouseEvent("mousedown", { bubbles: true })
    Object.defineProperty(mouseDownEvent, "composedPath", {
      value: () => [document.body, document, window],
    })
    const clickEvent = new MouseEvent("click", { bubbles: true })
    Object.defineProperty(clickEvent, "composedPath", {
      value: () => [document.body, document, window],
    })

    act(() => {
      document.body.dispatchEvent(mouseDownEvent)
      document.body.dispatchEvent(clickEvent)
    })

    expect(onOpenChangeRequest).toHaveBeenCalledWith(
      false,
      expect.objectContaining({ reason: "outside-press" }),
    )
    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false)
  })

  it("stays open when the press lands on a toast", async () => {
    renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    // Toasts render in the content UI's open shadow root, outside the popover.
    const host = document.createElement("div")
    document.body.append(host)
    const toast = document.createElement("li")
    toast.setAttribute("data-slot", "toast")
    const button = document.createElement("button")
    toast.append(button)
    host.attachShadow({ mode: "open" }).append(toast)

    act(() => {
      button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }))
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }))
    })

    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false)
    host.remove()
  })

  // Pressing a toast's button moves focus into it before the press itself: in
  // Chrome the popover hears focus leave first.
  it("stays open when focus moves from inside it to a toast", async () => {
    renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    // In the same tree as the popover, as the content UI renders both.
    const toast = document.createElement("li")
    toast.setAttribute("data-slot", "toast")
    const button = document.createElement("button")
    toast.append(button)
    document.body.append(toast)

    act(() => {
      screen
        .getAllByRole("button")
        .find((element) => element.closest("[data-testid=mock-rnd]"))!
        .focus()
    })
    // As a real press does: pointerdown, then focus moves to the button.
    await act(async () => {
      button.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }))
      button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }))
      button.focus()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false)
    toast.remove()
  })

  // The subtitle word card renders in its own shadow root and the corner toast
  // in another: the focus-out names only the toast's shadow host.
  it("stays open when a press moves focus to a toast in another shadow root", async () => {
    renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    const host = document.createElement("div")
    document.body.append(host)
    const toast = document.createElement("li")
    toast.setAttribute("data-slot", "toast")
    const button = document.createElement("button")
    toast.append(button)
    host.attachShadow({ mode: "open" }).append(toast)

    act(() => {
      screen
        .getAllByRole("button")
        .find((element) => element.closest("[data-testid=mock-rnd]"))!
        .focus()
    })
    await act(async () => {
      button.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }))
      button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }))
      button.focus()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    act(() => {
      button.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, composed: true }))
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }))
    })

    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false)
    host.remove()
  })

  it("closes on a later focus-out after a press on a toast has ended", async () => {
    renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    const toast = document.createElement("li")
    toast.setAttribute("data-slot", "toast")
    const toastButton = document.createElement("button")
    toast.append(toastButton)
    document.body.append(toast)
    const pageButton = document.createElement("button")
    document.body.append(pageButton)

    act(() => {
      toastButton.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }))
      toastButton.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, composed: true }))
      toastButton.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }))
    })
    // Then focus leaves by keyboard: no press is under way.
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }))
    })
    act(() => {
      screen
        .getAllByRole("button")
        .find((element) => element.closest("[data-testid=mock-rnd]"))!
        .focus()
    })
    await act(async () => {
      pageButton.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }))
      pageButton.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }))
      pageButton.focus()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false)
    toast.remove()
    pageButton.remove()
  })

  it("still closes when focus moves from inside it to the page", async () => {
    renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    const pageButton = document.createElement("button")
    document.body.append(pageButton)

    act(() => {
      screen
        .getAllByRole("button")
        .find((element) => element.closest("[data-testid=mock-rnd]"))!
        .focus()
    })
    await act(async () => {
      pageButton.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }))
      pageButton.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, composed: true }))
      pageButton.focus()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false)
    pageButton.remove()
  })

  it("keeps the popover open when pointer dismissal is disabled", async () => {
    render(
      <SelectionPopover.Root onOpenChange={onOpenChangeSpy} disablePointerDismissal>
        <SelectionPopover.Trigger>Open popover</SelectionPopover.Trigger>
        <SelectionPopover.Content>
          <SelectionPopover.Header className="border-b">
            <SelectionPopover.Title>Test Popover</SelectionPopover.Title>
            <div className="flex items-center gap-1">
              <SelectionPopover.Pin />
              <SelectionPopover.Close />
            </div>
          </SelectionPopover.Header>
          <SelectionPopover.Body>
            <div>Popover content</div>
          </SelectionPopover.Body>
        </SelectionPopover.Content>
      </SelectionPopover.Root>,
    )

    const trigger = screen.getByRole("button", { name: "Open popover" })
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(buildTriggerRect())

    fireEvent.click(trigger)
    flushRaf()

    await act(async () => {
      await Promise.resolve()
    })

    const mouseDownEvent = new MouseEvent("mousedown", { bubbles: true })
    Object.defineProperty(mouseDownEvent, "composedPath", {
      value: () => [document.body, document, window],
    })
    const clickEvent = new MouseEvent("click", { bubbles: true })
    Object.defineProperty(clickEvent, "composedPath", {
      value: () => [document.body, document, window],
    })

    act(() => {
      document.body.dispatchEvent(mouseDownEvent)
      document.body.dispatchEvent(clickEvent)
    })

    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false)
  })

  it("keeps a pinned popover open when clicking outside", async () => {
    renderPopover()

    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))

    await act(async () => {
      await Promise.resolve()
    })

    const mouseDownEvent = new MouseEvent("mousedown", { bubbles: true })
    Object.defineProperty(mouseDownEvent, "composedPath", {
      value: () => [document.body, document, window],
    })
    const clickEvent = new MouseEvent("click", { bubbles: true })
    Object.defineProperty(clickEvent, "composedPath", {
      value: () => [document.body, document, window],
    })

    act(() => {
      document.body.dispatchEvent(mouseDownEvent)
      document.body.dispatchEvent(clickEvent)
    })

    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false)
  })

  it("closes the popover when a press moves focus into an iframe", () => {
    renderPopover()

    blurWindowIntoIframe()

    expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false)
    expect(screen.queryByTestId("mock-rnd")).not.toBeInTheDocument()
  })

  it("keeps the popover open when the window loses focus to another window", () => {
    renderPopover()

    act(() => {
      window.dispatchEvent(new FocusEvent("blur"))
    })

    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false)
  })

  it("keeps a pinned popover open when a press moves focus into an iframe", () => {
    renderPopover()
    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))

    blurWindowIntoIframe()

    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false)
  })

  it("keeps the popover open on a press in an iframe when pointer dismissal is disabled", () => {
    renderPopover({ rootProps: { disablePointerDismissal: true } })

    blurWindowIntoIframe()

    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false)
  })

  it("keeps the popover open when clicking a registered portal boundary", () => {
    render(
      <SelectionPopover.Root onOpenChange={onOpenChangeSpy}>
        <SelectionPopover.Trigger>Open popover</SelectionPopover.Trigger>
        <SelectionPopover.Content>
          <SelectionPopover.Header className="border-b">
            <SelectionPopover.Title>Test Popover</SelectionPopover.Title>
            <div className="flex items-center gap-1">
              <SelectionPopover.Pin />
              <SelectionPopover.Close />
            </div>
          </SelectionPopover.Header>
          <SelectionPopover.Body>
            <div>Popover content</div>
            <PortalledBoundary />
          </SelectionPopover.Body>
        </SelectionPopover.Content>
      </SelectionPopover.Root>,
    )

    const trigger = screen.getByRole("button", { name: "Open popover" })
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(buildTriggerRect())

    fireEvent.click(trigger)
    flushRaf()

    const boundary = screen.getByTestId("portalled-boundary")
    const event = new MouseEvent("mousedown", { bubbles: true })
    Object.defineProperty(event, "composedPath", {
      value: () => [boundary, document.body, document, window],
    })

    act(() => {
      document.dispatchEvent(event)
    })

    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false)
  })

  it("resets the pinned state after closing and reopening", () => {
    const { trigger } = renderPopover()

    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )

    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByTestId("mock-rnd")).not.toBeInTheDocument()

    fireEvent.click(trigger)
    flushRaf()

    expect(screen.getByRole("button", { name: "Pin popover" })).toHaveAttribute(
      "aria-pressed",
      "false",
    )
  })

  it("restores focus to the trigger by default when closing", async () => {
    const { trigger } = renderPopover()
    const closeButton = screen.getByRole("button", { name: "Close" })

    closeButton.focus()
    expect(closeButton).toHaveFocus()

    fireEvent.click(closeButton)

    await act(async () => {
      await Promise.resolve()
    })

    expect(trigger).toHaveFocus()
  })

  it("supports opting out of trigger focus restoration on close", async () => {
    const { trigger } = renderPopover({
      contentProps: {
        finalFocus: false,
      },
    })
    const closeButton = screen.getByRole("button", { name: "Close" })

    closeButton.focus()
    expect(closeButton).toHaveFocus()

    fireEvent.click(closeButton)

    await act(async () => {
      await Promise.resolve()
    })

    expect(document.activeElement).not.toBe(trigger)
  })

  it("opens the next popover in a pinned popover's place, pinned, and closes the pinned one", () => {
    const { firstOnOpenChange, secondOnOpenChange, firstTrigger, secondTrigger } =
      renderTwoPopovers()

    fireEvent.click(firstTrigger)
    flushRaf()
    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))
    mockRect(screen.getByTestId("mock-rnd"), { left: 600, top: 300, width: 500, height: 220 })
    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 600, y: 300 })
    })
    flushRaf()

    fireEvent.click(secondTrigger)
    flushRaf()

    expect(firstOnOpenChange).toHaveBeenCalledWith(false)
    expect(secondOnOpenChange).toHaveBeenLastCalledWith(true)
    expect(screen.queryByText("First content")).not.toBeInTheDocument()
    expect(screen.getByText("Second content")).toBeInTheDocument()
    expect(latestRndProps?.default).toMatchObject({ x: 600, y: 300, width: 500, height: "auto" })
    expectLatestPosition({ x: 600, y: 300 })
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
  })

  it("hands the pin to a popover whose owner controls it", () => {
    const onPinnedChange = vi.fn<(pinned: boolean) => void>()
    render(
      <>
        <SelectionPopover.Root>
          <SelectionPopover.Trigger>Open first popover</SelectionPopover.Trigger>
          <SelectionPopover.Content>
            <SelectionPopover.Header>
              <SelectionPopover.Title>First Popover</SelectionPopover.Title>
              <SelectionPopover.Pin />
            </SelectionPopover.Header>
          </SelectionPopover.Content>
        </SelectionPopover.Root>
        <ControlledPinHarness onPinnedChange={onPinnedChange} />
      </>,
    )
    const firstTrigger = screen.getByRole("button", { name: "Open first popover" })
    const secondTrigger = screen.getByRole("button", { name: "Open popover" })
    vi.spyOn(firstTrigger, "getBoundingClientRect").mockReturnValue(buildTriggerRect())
    vi.spyOn(secondTrigger, "getBoundingClientRect").mockReturnValue(
      buildTriggerRect({ left: 320, top: 240 }),
    )

    fireEvent.click(firstTrigger)
    flushRaf()
    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))

    fireEvent.click(secondTrigger)
    flushRaf()

    expect(screen.queryByText("First Popover")).not.toBeInTheDocument()
    expect(onPinnedChange).toHaveBeenLastCalledWith(true)
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expectLatestPosition({ x: 120, y: 140 })
  })

  it("hands a resized pinned popover's size to the next popover", () => {
    const { firstTrigger, secondTrigger } = renderTwoPopovers()

    fireEvent.click(firstTrigger)
    flushRaf()
    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))
    const element = screen.getByTestId("mock-rnd")
    mockRect(element, { left: 100, top: 80, width: 680, height: 480 })
    act(() => {
      latestRndProps?.onResizeStop?.(
        new MouseEvent("mouseup"),
        "bottomRight",
        element,
        { width: 180, height: 180 },
        { x: 100, y: 80 },
      )
    })
    flushRaf()

    fireEvent.click(secondTrigger)
    flushRaf()

    expect(screen.getByText("Second content")).toBeInTheDocument()
    expect(latestRndProps?.default).toMatchObject({ x: 100, y: 80, width: 680, height: 480 })
    expectLatestPosition({ x: 100, y: 80 })
  })

  it("hands over a pinned popover's place in layout pixels on a page that scales it", () => {
    const { firstTrigger, secondTrigger } = renderTwoPopovers()

    fireEvent.click(firstTrigger)
    flushRaf()
    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))
    const element = screen.getByTestId("mock-rnd")
    mockRect(element, { left: 400, top: 200, width: 500, height: 220 })
    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 400, y: 200 })
    })
    flushRaf()

    // The page zooms <html> by 1.25: on screen the window is larger and further
    // from the corner than the position and size it is laid out with.
    Object.defineProperty(element, "getBoundingClientRect", {
      configurable: true,
      value: () => buildTriggerRect({ left: 500, top: 250, width: 625, height: 275 }),
    })
    Object.defineProperty(element, "offsetWidth", { configurable: true, get: () => 500 })
    Object.defineProperty(element, "offsetHeight", { configurable: true, get: () => 220 })

    fireEvent.click(secondTrigger)
    flushRaf()

    expect(screen.getByText("Second content")).toBeInTheDocument()
    expect(latestRndProps?.default).toMatchObject({ x: 400, y: 200, width: 500, height: "auto" })
    expect(latestRndProps?.position).toEqual({ x: 400, y: 200 })
  })

  it("hands the bottom edge a pinned popover holds to the next popover", () => {
    const { firstTrigger, secondTrigger } = renderTwoPopovers()

    fireEvent.click(firstTrigger)
    flushRaf()
    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))
    mockRect(screen.getByTestId("mock-rnd"), { left: 120, top: 620, width: 500, height: 280 })
    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 120, y: 620 })
    })
    flushRaf()

    fireEvent.click(secondTrigger)
    flushRaf()
    expectLatestPosition({ x: 120, y: 620 })

    // Taller content grows it upward, as it would the pinned popover.
    mockRect(screen.getByTestId("mock-rnd"), { left: 120, top: 620, width: 500, height: 360 })
    triggerResizeObserver()

    expectLatestPosition({ x: 120, y: 540 })
  })

  it("opens the next popover at its own anchor once the pinned one is unpinned", () => {
    const { firstTrigger, secondTrigger } = renderTwoPopovers()

    fireEvent.click(firstTrigger)
    flushRaf()
    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))
    fireEvent.click(screen.getByRole("button", { name: "Unpin popover" }))
    mockRect(screen.getByTestId("mock-rnd"), { left: 600, top: 300, width: 500, height: 220 })
    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 600, y: 300 })
    })
    flushRaf()

    fireEvent.click(secondTrigger)
    flushRaf()

    expect(screen.getByText("Second content")).toBeInTheDocument()
    expectLatestPosition({ x: 320, y: 240 })
    expect(screen.getByRole("button", { name: "Pin popover" })).toHaveAttribute(
      "aria-pressed",
      "false",
    )
  })

  it("opens the next popover at its own anchor once the pinned one is closed", () => {
    const { firstTrigger, secondTrigger } = renderTwoPopovers()

    fireEvent.click(firstTrigger)
    flushRaf()
    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))
    mockRect(screen.getByTestId("mock-rnd"), { left: 600, top: 300, width: 500, height: 220 })
    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 600, y: 300 })
    })
    flushRaf()
    fireEvent.click(screen.getByRole("button", { name: "Close" }))

    fireEvent.click(secondTrigger)
    flushRaf()

    expect(screen.getByText("Second content")).toBeInTheDocument()
    expectLatestPosition({ x: 320, y: 240 })
    expect(screen.getByRole("button", { name: "Pin popover" })).toHaveAttribute(
      "aria-pressed",
      "false",
    )
  })

  it("keeps a pinned popover where it is when its content remounts for new content", () => {
    render(<RemountingContentHarness />)
    flushRaf()

    const firstElement = screen.getByTestId("mock-rnd")
    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))
    mockRect(firstElement, { left: 640, top: 200, width: 500, height: 260 })
    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 640, y: 200 })
    })
    flushRaf()

    fireEvent.click(screen.getByRole("button", { name: "Next word" }))
    flushRaf()

    expect(screen.getByText("Card for word 2")).toBeInTheDocument()
    expect(screen.getByTestId("mock-rnd")).not.toBe(firstElement)
    expectLatestPosition({ x: 640, y: 200 })
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
  })

  it("opens content remounted for new content at its new anchor while unpinned", () => {
    render(<RemountingContentHarness />)
    flushRaf()

    const firstElement = screen.getByTestId("mock-rnd")
    expectLatestPosition({ x: 120, y: 140 })

    fireEvent.click(screen.getByRole("button", { name: "Next word" }))
    flushRaf()

    expect(screen.getByText("Card for word 2")).toBeInTheDocument()
    expect(screen.getByTestId("mock-rnd")).not.toBe(firstElement)
    expectLatestPosition({ x: 700, y: 520 })
  })

  it("restarts the same popover session when clicking the same trigger again while unpinned", () => {
    render(<ReopenablePopoverHarness />)

    const trigger = screen.getByRole("button", { name: "Open popover" })
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(buildTriggerRect())

    fireEvent.click(trigger)
    flushRaf()

    expect(screen.getByText("First selection")).toBeInTheDocument()

    const firstElement = screen.getByTestId("mock-rnd")

    fireEvent.click(trigger)
    flushRaf()

    expect(screen.getByText("First selection")).toBeInTheDocument()
    expect(screen.getByTestId("mock-rnd")).not.toBe(firstElement)
  })

  it("reuses a pinned popover in place when clicking the same trigger again", () => {
    const onReuseRequestSpy = vi.fn<(...args: any[]) => any>()
    render(<ReopenablePopoverHarness onReuseRequestSpy={onReuseRequestSpy} />)

    const trigger = screen.getByRole("button", { name: "Open popover" })
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(buildTriggerRect())

    fireEvent.click(trigger)
    flushRaf()

    expect(screen.getByText("First selection")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )

    const firstElement = screen.getByTestId("mock-rnd")
    const positionBeforeReuse = latestRndProps?.position
    updatePositionSpy.mockReset()
    updateSizeSpy.mockReset()

    fireEvent.click(screen.getByRole("button", { name: "Switch selection" }))
    fireEvent.click(trigger)
    flushRaf()

    expect(screen.getByText("Second selection")).toBeInTheDocument()
    expect(onReuseRequestSpy).toHaveBeenCalledWith({ anchor: { x: 120, y: 140 } })
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(screen.getByTestId("mock-rnd")).toBe(firstElement)
    expect(latestRndProps?.position).toEqual(positionBeforeReuse)
    expect(updatePositionSpy).not.toHaveBeenCalled()
    expect(updateSizeSpy).not.toHaveBeenCalled()
  })

  it("notifies pinned-state changes through onPinnedChange", () => {
    const onPinnedChangeSpy = vi.fn<(...args: any[]) => any>()
    render(<ControlledPinHarness onPinnedChange={onPinnedChangeSpy} />)

    const trigger = screen.getByRole("button", { name: "Open popover" })
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(buildTriggerRect())

    fireEvent.click(trigger)
    flushRaf()

    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))
    expect(onPinnedChangeSpy).toHaveBeenLastCalledWith(true)
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )

    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(onPinnedChangeSpy).toHaveBeenLastCalledWith(false)
  })

  it("opens at the requested anchor through actionsRef.requestOpen", () => {
    const actionsRef = React.createRef<{
      requestOpen: (anchor?: { x: number; y: number } | null) => void
    }>()
    render(<ActionsPopoverHarness actionsRef={actionsRef} />)

    expect(screen.queryByTestId("mock-rnd")).not.toBeInTheDocument()

    act(() => {
      actionsRef.current?.requestOpen({ x: 200, y: 160 })
    })

    expect(onOpenChangeSpy).toHaveBeenLastCalledWith(true)
    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
  })

  it("restarts an unpinned popover through actionsRef.requestOpen", () => {
    const actionsRef = React.createRef<{
      requestOpen: (anchor?: { x: number; y: number } | null) => void
    }>()
    const onReuseRequestSpy = vi.fn<(...args: any[]) => any>()
    render(<ActionsPopoverHarness actionsRef={actionsRef} onReuseRequest={onReuseRequestSpy} />)

    act(() => {
      actionsRef.current?.requestOpen({ x: 200, y: 160 })
    })
    flushRaf()

    onOpenChangeSpy.mockReset()

    act(() => {
      actionsRef.current?.requestOpen({ x: 400, y: 320 })
    })

    expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false)

    flushRaf()

    expect(onOpenChangeSpy).toHaveBeenLastCalledWith(true)
    expect(onReuseRequestSpy).not.toHaveBeenCalled()
    expect(screen.getByTestId("mock-rnd")).toBeInTheDocument()
  })

  it("reuses a pinned popover through actionsRef.requestOpen without moving it", () => {
    const actionsRef = React.createRef<{
      requestOpen: (anchor?: { x: number; y: number } | null) => void
    }>()
    const onReuseRequestSpy = vi.fn<(...args: any[]) => any>()
    render(<ActionsPopoverHarness actionsRef={actionsRef} onReuseRequest={onReuseRequestSpy} />)

    act(() => {
      actionsRef.current?.requestOpen({ x: 200, y: 160 })
    })
    flushRaf()

    fireEvent.click(screen.getByRole("button", { name: "Pin popover" }))

    const firstElement = screen.getByTestId("mock-rnd")
    const positionBeforeReuse = latestRndProps?.position
    onOpenChangeSpy.mockReset()

    act(() => {
      actionsRef.current?.requestOpen({ x: 400, y: 320 })
    })
    flushRaf()

    expect(onReuseRequestSpy).toHaveBeenCalledWith({ anchor: { x: 400, y: 320 } })
    expect(onOpenChangeSpy).not.toHaveBeenCalled()
    expect(screen.getByTestId("mock-rnd")).toBe(firstElement)
    expect(latestRndProps?.position).toEqual(positionBeforeReuse)
    expect(screen.getByRole("button", { name: "Unpin popover" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
  })

  it("keeps growing downward until streamed content reaches the viewport bottom", async () => {
    const { element } = renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    mockRect(element, { left: 120, top: 500, width: 500, height: 280 })

    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 120, y: 500 })
    })
    flushRaf()

    updatePositionSpy.mockReset()

    mockRect(element, { left: 120, top: 500, width: 500, height: 320 })
    triggerResizeObserver()
    flushRaf()

    expect(updatePositionSpy).not.toHaveBeenCalled()
    expectLatestPosition({ x: 120, y: 500 })
  })

  it("grows upward once streamed content reaches the viewport bottom", async () => {
    const { element } = renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    mockRect(element, { left: 120, top: 500, width: 500, height: 280 })

    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 120, y: 500 })
    })
    flushRaf()

    updatePositionSpy.mockReset()

    mockRect(element, { left: 120, top: 500, width: 500, height: 420 })
    triggerResizeObserver()

    expectLatestPosition({ x: 120, y: 480 })
  })

  it("keeps a dragged popover bottom-anchored while streamed content keeps growing", async () => {
    const { element } = renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    mockRect(element, { left: 120, top: 620, width: 500, height: 280 })

    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 120, y: 620 })
    })
    flushRaf()

    updatePositionSpy.mockReset()

    mockRect(element, { left: 120, top: 620, width: 500, height: 360 })
    triggerResizeObserver()

    expectLatestPosition({ x: 120, y: 540 })
  })

  it("opens above an anchor that asks for it, and keeps growing upward from there", () => {
    const { element } = renderPopover({
      rootProps: { anchor: { x: 120, y: 700, above: true } },
    })

    expectLatestPosition({ x: 120, y: 480 })

    // Moved within the same frame, so it never shows over what is below it.
    mockRect(element, { left: 120, top: 480, width: 500, height: 300 })
    triggerResizeObserver()

    expectLatestPosition({ x: 120, y: 400 })
  })

  it("keeps dragging aligned to viewport coordinates when the rnd parent has a vertical offset", async () => {
    mockRndOffset = { left: 0, top: 80 }

    const { element } = renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    mockRect(element, { left: 120, top: 140, width: 500, height: 220 })

    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 120, y: 620 })
    })

    expectLatestPosition({ x: 120, y: 620 })
    expect(updatePositionSpy).not.toHaveBeenCalled()
  })

  it("reduces left and top space before shrinking a manually resized popover", () => {
    const { element } = renderPopover()
    mockRect(element, { left: 100, top: 80, width: 680, height: 480 })

    act(() => {
      latestRndProps?.onResizeStop?.(
        new MouseEvent("mouseup"),
        "bottomRight",
        element,
        { width: 180, height: 180 },
        { x: 100, y: 80 },
      )
    })

    flushRaf()

    updatePositionSpy.mockReset()
    updateSizeSpy.mockReset()

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 700,
    })
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 500,
    })

    act(() => {
      window.dispatchEvent(new Event("resize"))
    })
    flushRaf()

    expect(updateSizeSpy).not.toHaveBeenCalled()
    expectLatestPosition({ x: 20, y: 20 })
  })

  it("restores the remembered offset and size after the viewport grows again", () => {
    const { element } = renderPopover()
    mockRect(element, { left: 100, top: 80, width: 680, height: 480 })

    act(() => {
      latestRndProps?.onResizeStop?.(
        new MouseEvent("mouseup"),
        "bottomRight",
        element,
        { width: 180, height: 180 },
        { x: 100, y: 80 },
      )
    })

    flushRaf()

    updatePositionSpy.mockReset()
    updateSizeSpy.mockReset()

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 600,
    })
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 400,
    })

    act(() => {
      window.dispatchEvent(new Event("resize"))
    })
    flushRaf()

    expect(updateSizeSpy).toHaveBeenCalledWith({ width: 600, height: 400 })
    expectLatestPosition({ x: 0, y: 0 })

    updatePositionSpy.mockReset()
    updateSizeSpy.mockReset()
    mockRect(element, { left: 0, top: 0, width: 600, height: 400 })

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 900,
    })
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 700,
    })

    act(() => {
      window.dispatchEvent(new Event("resize"))
    })
    flushRaf()

    expect(updateSizeSpy).toHaveBeenCalledWith({ width: 680, height: 480 })
    expectLatestPosition({ x: 100, y: 80 })
  })

  it("cancels stale auto-layout on drag start and reclamps once dragging stops", async () => {
    const { element } = renderPopover()

    await act(async () => {
      await Promise.resolve()
    })

    mockRect(element, { left: 120, top: 620, width: 500, height: 280 })

    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 120, y: 620 })
    })
    updatePositionSpy.mockReset()
    updateSizeSpy.mockReset()

    act(() => {
      latestRndProps?.onDragStart?.()
    })

    mockRect(element, { left: 120, top: 620, width: 500, height: 360 })
    triggerResizeObserver()

    expect(updatePositionSpy).not.toHaveBeenCalled()
    expect(updateSizeSpy).not.toHaveBeenCalled()
    expectLatestPosition({ x: 120, y: 620 })

    mockRect(element, { left: 120, top: 620, width: 500, height: 400 })
    triggerResizeObserver()

    expect(updatePositionSpy).not.toHaveBeenCalled()
    expect(updateSizeSpy).not.toHaveBeenCalled()
    expectLatestPosition({ x: 120, y: 620 })

    act(() => {
      latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 120, y: 620 })
    })

    expectLatestPosition({ x: 120, y: 500 })
  })

  // The panel takes the window's right 400 pixels, and the page is left of it.
  describe("with the side panel open in the page", () => {
    beforeEach(() => {
      vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1200)
      document.documentElement.style.setProperty(IN_PAGE_PANEL_WIDTH_VAR, "400px")
    })

    afterEach(() => {
      document.documentElement.style.removeProperty(IN_PAGE_PANEL_WIDTH_VAR)
    })

    it("opens left of the panel", () => {
      renderPopover({ triggerRect: buildTriggerRect({ left: 1000, top: 200 }) })

      expectLatestPosition({ x: 300, y: 200 })
    })

    it("stops a drag at the panel's edge", () => {
      renderPopover()

      act(() => {
        latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 900, y: 100 })
      })
      flushRaf()

      expectLatestPosition({ x: 300, y: 100 })
    })

    it("has the whole window while a video is full screen over the panel", () => {
      // jsdom has no Fullscreen API.
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        get: () => document.createElement("video"),
      })

      try {
        renderPopover({ triggerRect: buildTriggerRect({ left: 650, top: 200 }) })

        expectLatestPosition({ x: 650, y: 200 })
      } finally {
        Reflect.deleteProperty(document, "fullscreenElement")
      }
    })
  })

  // The window is 1200 x 900 screen pixels: 960 x 720 of the popover's own CSS
  // pixels once the page zooms by 1.25, the units Rnd and the layout work in.
  describe("on a page that zooms <html> or <body>", () => {
    beforeEach(() => {
      zoomPage(1.25)
    })

    it("gives Rnd the page's zoom as its scale", () => {
      renderPopover()

      expect(latestRndProps?.scale).toBe(1.25)
    })

    it("gives Rnd the page's new zoom when a gesture starts after the page changed it", () => {
      const { element } = renderPopover()

      // Nothing renders the popover when the page changes its zoom.
      zoomPage(1)
      expect(latestRndProps?.scale).toBe(1.25)

      fireEvent.pointerDown(element, { button: 0 })

      expect(latestRndProps?.scale).toBe(1)
    })

    it("stays where it is when the page changes its zoom before a gesture", () => {
      const { element } = renderPopover({ triggerRect: buildTriggerRect({ left: 400, top: 200 }) })
      expectLatestPosition({ x: 320, y: 160 })

      zoomPage(1)
      fireEvent.pointerDown(element, { button: 0 })

      expectLatestPosition({ x: 320, y: 160 })
    })

    it("opens at its anchor", () => {
      renderPopover({ triggerRect: buildTriggerRect({ left: 400, top: 200 }) })

      expectLatestPosition({ x: 320, y: 160 })
    })

    it("stops a drag at the screen's right and bottom edges", () => {
      renderPopover()

      act(() => {
        latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 900, y: 700 })
      })
      flushRaf()

      expectLatestPosition({ x: 460, y: 500 })
    })

    it("keeps a popover dragged to the bottom edge there as its content grows", () => {
      const { element } = renderPopover()

      act(() => {
        latestRndProps?.onDragStop?.(new MouseEvent("mouseup"), { x: 120, y: 500 })
      })
      flushRaf()
      mockRect(element, { left: 120, top: 500, width: 500, height: 300 })
      triggerResizeObserver()

      expectLatestPosition({ x: 120, y: 420 })
    })
  })

  it("merges Base UI render props into a custom trigger element", () => {
    renderPopover({ customTrigger: true })

    const customTrigger = screen.getByTestId("custom-trigger")
    expect(customTrigger).toHaveClass("custom-trigger", "px-2", "h-7")
    expect(onOpenChangeSpy).toHaveBeenCalledWith(true)
  })
})
