"use client"

import type { LookedUpText } from "./keep-above-window"
import type { SelectionPopoverPlace } from "./use-selection-popover-layout"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { IconGripHorizontal, IconPin, IconPinnedFilled, IconX } from "@tabler/icons-react"
import * as React from "react"
import { Rnd } from "react-rnd"
import { Button } from "@/components/ui/base-ui/button"
import { NOTRANSLATE_CLASS } from "@/utils/constants/dom-labels"
import {
  SELECTION_CONTENT_OVERLAY_LAYERS,
  SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE,
} from "@/utils/constants/selection-overlay-layers"
import { markPagePanelOpen } from "@/utils/page-panels"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { cn } from "@/utils/styles/utils"
import { keepAboveWindow } from "./keep-above-window"
import { usePreventScrollThrough } from "./use-prevent-scroll-through"
import {
  getPageScale,
  opensFromBottom,
  SELECTION_POPOVER_DRAG_HANDLE_CLASS,
  SELECTION_POPOVER_NO_DRAG_SELECTOR,
  SELECTION_POPOVER_RESIZE_HANDLE_STYLES,
  SELECTION_POPOVER_RESIZE_HANDLES,
  SELECTION_POPOVER_RESIZE_HANDLES_CLASS,
  useSelectionPopoverLayout,
} from "./use-selection-popover-layout"

interface SelectionPopoverPosition {
  x: number
  y: number
  /**
   * Opens with its bottom edge at `y` and grows upward, instead of opening at `y`. Neither counts
   * where a window comes up from the bottom of a phone's screen (opensFromBottom).
   */
  above?: boolean
}

interface SelectionPopoverActions {
  requestOpen: (anchor?: SelectionPopoverPosition | null) => void
}

type SelectionPopoverPortalContainer =
  | HTMLElement
  | ShadowRoot
  | React.RefObject<HTMLElement | ShadowRoot | null>
  | null

interface SelectionPopoverRootContextValue {
  instanceId: string
  open: boolean
  setOpen: (value: boolean | ((value: boolean) => boolean)) => void
  anchor: SelectionPopoverPosition | null
  setAnchor: (value: SelectionPopoverPosition | null) => void
  pinned: boolean
  setPinned: (value: boolean | ((value: boolean) => boolean)) => void
  requestOpen: (anchor?: SelectionPopoverPosition | null) => void
  triggerElement: HTMLElement | null
  setTriggerElement: React.Dispatch<React.SetStateAction<HTMLElement | null>>
  /** Reads the place of the window the content shows, set by the content. */
  placeReaderRef: React.RefObject<(() => SelectionPopoverPlace | null) | null>
}

interface SelectionPopoverContentContextValue {
  close: () => void
  isDragging: boolean
  portalContainer: SelectionPopoverPortalContainer
  setBodyElement: (node: HTMLDivElement | null) => void
}

const SelectionPopoverRootContext = React.createContext<SelectionPopoverRootContextValue | null>(
  null,
)
const SelectionPopoverContentContext =
  React.createContext<SelectionPopoverContentContextValue | null>(null)
const SELECTION_POPOVER_OPEN_EVENT = "read-frog:selection-popover-open"
const SELECTION_POPOVER_DISMISS_EVENT = "read-frog:selection-popover-dismiss"

/**
 * Closes the open window as a press beside it does: not a pinned one. For a finger held on the
 * page, which sends none of what Base UI closes a window for.
 */
export function dismissSelectionPopover(): void {
  window.dispatchEvent(new CustomEvent(SELECTION_POPOVER_DISMISS_EVENT))
}

interface PinnedPlace {
  owner: string
  read: () => SelectionPopoverPlace | null
}

// The place of the pinned popover, if one is pinned. Every popover in a page's
// content runtime shares this module (the toolbar's translation and actions,
// difficult words, subtitle words), so whichever opens next, of any kind, opens
// there and takes the pin, while the pinned one closes as it always has when
// another opens. Content remounted for new content shows anew, and takes its
// own popover's place the same way.
let pinnedPlace: PinnedPlace | null = null

function publishPinnedPlace(place: PinnedPlace) {
  pinnedPlace = place
  return () => {
    if (pinnedPlace === place) {
      pinnedPlace = null
    }
  }
}

/** Where the pinned window starts on the screen, or null with none pinned. */
export function readPinnedWindowTop(): number | null {
  const place = readPinnedPlace()?.place
  return place ? place.rect.y * getPageScale() : null
}

function readPinnedPlace() {
  const published = pinnedPlace
  const place = published?.read()
  return published && place ? { owner: published.owner, place } : null
}

/**
 * The pinned place a window takes as it shows (null when none is pinned), read
 * once each time it shows: when the popover opens, or its content mounts open.
 * Read while rendering, before a content remounted for new content takes the
 * place of the old one, whose window is still there to be read.
 */
function usePinnedStartPlace(shown: boolean) {
  const [start, setStart] = React.useState(() => ({
    shown,
    pinned: shown ? readPinnedPlace() : null,
  }))

  if (start.shown !== shown) {
    const next = { shown, pinned: shown ? readPinnedPlace() : null }
    setStart(next)
    return next.pinned
  }

  return start.pinned
}

function useSelectionPopoverRootContext() {
  const context = React.use(SelectionPopoverRootContext)
  if (!context) {
    throw new Error("SelectionPopover components must be used within SelectionPopover.Root.")
  }

  return context
}

function useSelectionPopoverContentContext() {
  const context = React.use(SelectionPopoverContentContext)
  if (!context) {
    throw new Error("SelectionPopover content slots must be used within SelectionPopover.Content.")
  }

  return context
}

/** Closes the popover the caller is drawn in; does nothing outside one. */
export function useSelectionPopoverClose(): () => void {
  return React.use(SelectionPopoverContentContext)?.close ?? noop
}

function noop() {}

export function useSelectionPopoverOverlayProps() {
  const context = React.use(SelectionPopoverContentContext)

  return {
    container: context?.portalContainer,
    positionerClassName: context ? SELECTION_CONTENT_OVERLAY_LAYERS.popoverOverlay : undefined,
  }
}

const TOAST_SELECTOR = '[data-slot="toast"]'

function isEventInToast(event: Event): boolean {
  return event
    .composedPath()
    .some((node) => node instanceof Element && node.matches(TOAST_SELECTOR))
}

// A toast sits outside the popover, but what it offers can belong to the
// popover: the read-aloud toast's "Use Read Frog voice" reads the popover's
// text again, and the popover's speak button is what stops it. Pressing a
// toast's button first moves focus into it, which Chrome reports as focus
// leaving the popover before the press itself arrives. When the toast is in
// another shadow root than the popover (the subtitle word card has its own),
// that focus-out names only the root's host, so a press that started on a
// toast counts too.
function isMoveToToast(
  { reason, event }: DialogPrimitive.Root.ChangeEventDetails,
  pressStartedOnToast: boolean,
): boolean {
  if (reason === "outside-press") return isEventInToast(event)
  if (reason === "focus-out" && event instanceof FocusEvent) {
    const next = event.relatedTarget
    return pressStartedOnToast || (next instanceof Element && next.closest(TOAST_SELECTOR) !== null)
  }
  return false
}

function SelectionPopoverRoot({
  anchor: anchorProp,
  children,
  defaultOpen = false,
  defaultPinned = false,
  disablePointerDismissal = false,
  open: openProp,
  pinned: pinnedProp,
  actionsRef,
  onAnchorChange,
  onOpenChange,
  onOpenChangeRequest,
  onPinnedChange,
  onReuseRequest,
}: {
  anchor?: SelectionPopoverPosition | null
  children: React.ReactNode
  defaultOpen?: boolean
  defaultPinned?: boolean
  disablePointerDismissal?: boolean
  open?: boolean
  pinned?: boolean
  actionsRef?: React.RefObject<SelectionPopoverActions | null>
  onAnchorChange?: (anchor: SelectionPopoverPosition | null) => void
  onOpenChange?: (open: boolean) => void
  onOpenChangeRequest?: (
    open: boolean,
    eventDetails: DialogPrimitive.Root.ChangeEventDetails,
  ) => void
  onPinnedChange?: (pinned: boolean) => void
  onReuseRequest?: (details: { anchor: SelectionPopoverPosition | null }) => void
}) {
  const instanceId = React.useId()
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen)
  const [uncontrolledAnchor, setUncontrolledAnchor] =
    React.useState<SelectionPopoverPosition | null>(null)
  const [uncontrolledPinned, setUncontrolledPinned] = React.useState(defaultPinned)
  const [triggerElement, setTriggerElement] = React.useState<HTMLElement | null>(null)
  const reopenFrameRef = React.useRef<number | null>(null)
  const placeReaderRef = React.useRef<(() => SelectionPopoverPlace | null) | null>(null)
  const open = openProp ?? uncontrolledOpen
  const anchor = anchorProp ?? uncontrolledAnchor
  const pinned = pinnedProp ?? uncontrolledPinned

  const setPinned = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const nextPinned = typeof value === "function" ? value(pinned) : value

      if (pinnedProp === undefined) {
        setUncontrolledPinned(nextPinned)
      }

      onPinnedChange?.(nextPinned)
    },
    [onPinnedChange, pinned, pinnedProp],
  )

  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const nextOpen = typeof value === "function" ? value(open) : value

      if (!nextOpen && pinned) {
        setPinned(false)
      }

      if (openProp === undefined) {
        setUncontrolledOpen(nextOpen)
      }

      onOpenChange?.(nextOpen)
    },
    [onOpenChange, open, openProp, pinned, setPinned],
  )

  const setAnchor = React.useCallback(
    (value: SelectionPopoverPosition | null) => {
      if (anchorProp === undefined) {
        setUncontrolledAnchor(value)
      }

      onAnchorChange?.(value)
    },
    [anchorProp, onAnchorChange],
  )

  const requestOpen = React.useCallback(
    (nextAnchor: SelectionPopoverPosition | null = null) => {
      if (open && pinned) {
        // A pinned popover is reused in place: keep its anchor, layout, and
        // pin state, and let the consumer swap session-scoped content via
        // onReuseRequest. Re-dispatch the open event to re-assert exclusivity.
        window.dispatchEvent(
          new CustomEvent(SELECTION_POPOVER_OPEN_EVENT, {
            detail: { instanceId },
          }),
        )
        onReuseRequest?.({ anchor: nextAnchor })
        return
      }

      if (open) {
        // Reopen on the next frame so controlled consumers observe a full
        // close/open cycle and can refresh session-scoped state from the
        // current selection.
        if (reopenFrameRef.current !== null) {
          cancelAnimationFrame(reopenFrameRef.current)
        }
        setOpen(false)
        reopenFrameRef.current = requestAnimationFrame(() => {
          reopenFrameRef.current = null
          if (nextAnchor) {
            setAnchor(nextAnchor)
          }
          setOpen(true)
        })
        return
      }

      if (nextAnchor) {
        setAnchor(nextAnchor)
      }
      setOpen(true)
    },
    [instanceId, onReuseRequest, open, pinned, setAnchor, setOpen],
  )

  React.useImperativeHandle(actionsRef, () => ({ requestOpen }), [requestOpen])

  React.useEffect(() => {
    return () => {
      if (reopenFrameRef.current !== null) {
        cancelAnimationFrame(reopenFrameRef.current)
      }
    }
  }, [])

  React.useEffect(() => {
    if (!open) {
      return undefined
    }

    const handlePeerPopoverOpen = (event: Event) => {
      const customEvent = event as CustomEvent<{ instanceId?: string }>
      if (customEvent.detail?.instanceId && customEvent.detail.instanceId !== instanceId) {
        setOpen(false)
      }
    }

    window.addEventListener(SELECTION_POPOVER_OPEN_EVENT, handlePeerPopoverOpen)
    window.dispatchEvent(
      new CustomEvent(SELECTION_POPOVER_OPEN_EVENT, {
        detail: { instanceId },
      }),
    )

    return () => {
      window.removeEventListener(SELECTION_POPOVER_OPEN_EVENT, handlePeerPopoverOpen)
    }
  }, [instanceId, open, setOpen])

  React.useEffect(() => {
    if (!open) return undefined
    return markPagePanelOpen("selectionWindow")
  }, [open])

  React.useEffect(() => {
    if (!open || !pinned) {
      return undefined
    }

    return publishPinnedPlace({
      owner: instanceId,
      read: () => placeReaderRef.current?.() ?? null,
    })
  }, [instanceId, open, pinned])

  // Whether the press under way started on a toast: set on pointerdown, which
  // comes before the focus move, and cleared on the click that ends the press
  // (a tap moves focus only after pointerup) or on a key.
  const pressStartedOnToastRef = React.useRef(false)
  React.useEffect(() => {
    if (!open || pinned || disablePointerDismissal) {
      return undefined
    }
    const handlePointerDown = (event: Event) => {
      pressStartedOnToastRef.current = isEventInToast(event)
    }
    const handlePressEnd = () => {
      pressStartedOnToastRef.current = false
    }
    document.addEventListener("pointerdown", handlePointerDown, true)
    document.addEventListener("click", handlePressEnd, true)
    document.addEventListener("keydown", handlePressEnd, true)
    return () => {
      pressStartedOnToastRef.current = false
      document.removeEventListener("pointerdown", handlePointerDown, true)
      document.removeEventListener("click", handlePressEnd, true)
      document.removeEventListener("keydown", handlePressEnd, true)
    }
  }, [disablePointerDismissal, open, pinned])

  // A parent may pass a new handler with each render, as while an answer streams in.
  const close = React.useEffectEvent(() => setOpen(false))
  React.useEffect(() => {
    if (!open || pinned || disablePointerDismissal) {
      return undefined
    }

    // A press inside an iframe never reaches this document, so Base UI cannot
    // treat it as an outside press: on readfrog.app, whose ebook reader shows
    // the book in one, clicking elsewhere in the book left the popover open.
    // This window sees its own blur instead, with the frame as the active
    // element, once the press moves focus into the frame. Firefox makes it that
    // only after the event.
    let blurTimer: ReturnType<typeof setTimeout> | undefined
    const handleWindowBlur = () => {
      clearTimeout(blurTimer)
      blurTimer = setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) close()
      })
    }

    const handleDismiss = () => close()

    window.addEventListener("blur", handleWindowBlur)
    window.addEventListener(SELECTION_POPOVER_DISMISS_EVENT, handleDismiss)
    return () => {
      clearTimeout(blurTimer)
      window.removeEventListener("blur", handleWindowBlur)
      window.removeEventListener(SELECTION_POPOVER_DISMISS_EVENT, handleDismiss)
    }
  }, [disablePointerDismissal, open, pinned])

  const contextValue = React.useMemo(
    () => ({
      instanceId,
      open,
      setOpen,
      anchor,
      setAnchor,
      pinned,
      setPinned,
      requestOpen,
      triggerElement,
      setTriggerElement,
      placeReaderRef,
    }),
    [anchor, instanceId, open, pinned, requestOpen, setAnchor, setOpen, setPinned, triggerElement],
  )

  return (
    <SelectionPopoverRootContext value={contextValue}>
      <DialogPrimitive.Root
        open={open}
        onOpenChange={(nextOpen, eventDetails) => {
          if (!nextOpen && isMoveToToast(eventDetails, pressStartedOnToastRef.current)) {
            return
          }
          onOpenChangeRequest?.(nextOpen, eventDetails)
          if (eventDetails.isCanceled) {
            return
          }
          setOpen(nextOpen)
        }}
        disablePointerDismissal={pinned || disablePointerDismissal}
        modal={false}
      >
        {children}
      </DialogPrimitive.Root>
    </SelectionPopoverRootContext>
  )
}

function SelectionPopoverTrigger({
  className,
  children,
  render,
  ...props
}: useRender.ComponentProps<"button"> & React.ComponentProps<"button">) {
  const { open, requestOpen, setTriggerElement } = useSelectionPopoverRootContext()

  const handleClick = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const rect = event.currentTarget.getBoundingClientRect()
      setTriggerElement(event.currentTarget)
      requestOpen({ x: rect.left, y: rect.top })
    },
    [requestOpen, setTriggerElement],
  )

  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        type: "button",
        className: cn(
          "flex h-7 shrink-0 cursor-pointer items-center justify-center px-2 hover:bg-muted",
          className,
        ),
        children,
        onClick: handleClick,
      },
      props,
    ),
    render,
    state: {
      slot: "selection-popover-trigger",
      open,
    },
  })
}

type SelectionPopoverShellProps = Omit<
  React.ComponentProps<"div">,
  "onDrag" | "onDragStart" | "ref"
> &
  Omit<ReturnType<typeof useSelectionPopoverLayout>, "readPlace" | "holdsBottomEdge"> & {
    maxHeight?: number
    ref?: React.Ref<HTMLDivElement>
  }

function SelectionPopoverShell({
  children,
  className,
  defaultLayout,
  handleDrag,
  handleDragStart,
  handleDragStop,
  handleResizeStop,
  handleWheel,
  handlePointerDown,
  isDragging: _isDragging,
  maxHeight: givenMaxHeight,
  minHeight,
  minWidth,
  onMouseDown,
  onMouseUp,
  position,
  rndRef,
  scale,
  unseen,
  ref: forwardedRef,
  style,
  ...props
}: SelectionPopoverShellProps) {
  const assignRndRef = React.useCallback(
    (instance: Rnd | null) => {
      rndRef.current = instance
      const element = instance?.getSelfElement() as HTMLDivElement | null

      if (typeof forwardedRef === "function") {
        forwardedRef(element)
        return
      }

      if (forwardedRef) {
        forwardedRef.current = element
      }
    },
    [forwardedRef, rndRef],
  )
  // On a phone the text it is about stays in sight above it, where there is height for both. In px:
  // a rem here is the page's own.
  const seenHeight = `(100% - ${unseen.top / scale}px)`
  const maxHeight = opensFromBottom()
    ? (givenMaxHeight ?? `max(0.65 * ${seenHeight}, min(${seenHeight}, 320px))`)
    : "100%"

  return (
    <Rnd
      ref={assignRndRef}
      bounds="window"
      scale={scale}
      default={defaultLayout}
      position={position}
      minWidth={minWidth}
      minHeight={minHeight}
      // Of the full-window overlay the popover sits in: the window in the
      // popover's own CSS pixels, which 100vw and 100vh are not on a page that
      // zooms itself. Rnd and re-resizable read a percentage against it too.
      maxWidth="100%"
      maxHeight={maxHeight}
      dragHandleClassName={SELECTION_POPOVER_DRAG_HANDLE_CLASS}
      cancel={SELECTION_POPOVER_NO_DRAG_SELECTOR}
      // react-draggable's hack clears the page's selection a frame after a drag
      // ends or the popover unmounts. Closing the popover by selecting other
      // text then wiped that new selection. The drag handle is `select-none`, so
      // a drag starts no selection to clear.
      enableUserSelectHack={false}
      // On a phone the handles would lie over the window's own buttons.
      enableResizing={isPhoneOrTabletBrowser() ? false : SELECTION_POPOVER_RESIZE_HANDLES}
      resizeHandleStyles={SELECTION_POPOVER_RESIZE_HANDLE_STYLES}
      resizeHandleWrapperClass={SELECTION_POPOVER_RESIZE_HANDLES_CLASS}
      onMouseDown={
        onMouseDown
          ? (e) => onMouseDown(e as unknown as React.MouseEvent<HTMLDivElement>)
          : undefined
      }
      onMouseUp={
        onMouseUp ? (e) => onMouseUp(e as unknown as React.MouseEvent<HTMLDivElement>) : undefined
      }
      {...props}
      className={cn(
        `pointer-events-auto flex flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg ${NOTRANSLATE_CLASS}`,
        className,
      )}
      {...{ [SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE]: "" }}
      style={{
        display: "flex",
        ...style,
        opacity: "var(--rf-selection-opacity, 1)",
        maxWidth: "100%",
        maxHeight,
      }}
      onDragStart={() => {
        handleDragStart()
      }}
      onDrag={(_, data) => {
        handleDrag({ x: data.x, y: data.y })
      }}
      onDragStop={(_, data) => {
        handleDragStop({ x: data.x, y: data.y })
      }}
      onResizeStop={(_, __, elementRef, ___, resizedPosition) => {
        handleResizeStop(elementRef, { x: resizedPosition.x, y: resizedPosition.y })
      }}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
    >
      {children}
    </Rnd>
  )
}

function SelectionPopoverContent({
  className,
  children,
  container,
  finalFocus,
  lookedUpText,
  maxHeight,
  render,
  ...props
}: useRender.ComponentProps<"div"> &
  React.ComponentProps<"div"> & {
    container?: SelectionPopoverPortalContainer
    /** On a phone, where it comes up from below: how tall it can be, in px, in place of the default. */
    maxHeight?: number
    /**
     * The page's text it is about, to keep in sight on a phone, where it comes up from below. A
     * new one for each selection it takes: once the reader has scrolled the page, only that
     * brings the text back in sight.
     */
    lookedUpText?: LookedUpText | null
    finalFocus?: DialogPrimitive.Popup.Props["finalFocus"]
  }) {
  const { instanceId, open, setOpen, setPinned, anchor, triggerElement, placeReaderRef } =
    useSelectionPopoverRootContext()
  // Tracked as state (not a ref) so listeners re-attach when Body remounts
  // while the popover stays open, e.g. a pinned popover reused for a new
  // selection session.
  const [bodyElement, setBodyElement] = React.useState<HTMLDivElement | null>(null)
  const popupRef = React.useRef<HTMLDivElement>(null)
  const startPlace = usePinnedStartPlace(open)

  const {
    rndRef,
    scale,
    isDragging,
    position,
    defaultLayout,
    minWidth,
    minHeight,
    handleDragStart,
    handleDrag,
    handleDragStop,
    handleResizeStop,
    handleWheel,
    handlePointerDown,
    unseen,
    readPlace,
    holdsBottomEdge,
  } = useSelectionPopoverLayout({
    anchor,
    isVisible: open,
    startPlace: startPlace?.place,
  })

  React.useLayoutEffect(() => {
    placeReaderRef.current = readPlace
    return () => {
      if (placeReaderRef.current === readPlace) {
        placeReaderRef.current = null
      }
    }
  }, [placeReaderRef, readPlace])

  // Opened in another popover's pinned place, this one is the pinned window now.
  const takePin = React.useEffectEvent(() => {
    setPinned(true)
  })
  React.useLayoutEffect(() => {
    if (startPlace && startPlace.owner !== instanceId) {
      takePin()
    }
  }, [instanceId, startPlace])

  const handleClose = React.useCallback(() => {
    setOpen(false)
  }, [setOpen])

  usePreventScrollThrough({
    isEnabled: open,
    element: bodyElement,
  })

  React.useEffect(() => {
    const shell = bodyElement?.closest<HTMLElement>(`[${SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE}]`)
    if (!shell || !lookedUpText || !opensFromBottom()) return undefined
    return keepAboveWindow(shell, lookedUpText, holdsBottomEdge)
  }, [bodyElement, holdsBottomEdge, lookedUpText])

  // On a phone nothing in the selection UI can be selected (see insertShadowRootUIWrapperInto), but
  // for an error's request id. The text in here can once it is pressed: no press tells of a handle
  // dragged in from the page.
  React.useEffect(() => {
    if (!bodyElement || !isPhoneOrTabletBrowser()) return undefined
    const takeSelecting = (event: Event) => {
      bodyElement.style.userSelect = event.composedPath().includes(bodyElement) ? "text" : ""
    }
    // Edge can have only the second for a finger: see `createFingersDown`.
    const presses = ["pointerdown", "touchstart"]
    for (const type of presses) {
      document.addEventListener(type, takeSelecting, { capture: true, passive: true })
    }
    return () => {
      for (const type of presses) {
        document.removeEventListener(type, takeSelecting, { capture: true })
      }
    }
  }, [bodyElement])

  const contentContextValue = React.useMemo(
    () => ({
      close: handleClose,
      isDragging,
      portalContainer: container ?? null,
      setBodyElement,
    }),
    [container, handleClose, isDragging, setBodyElement],
  )

  const shell = useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        // Rnd around it has `user-select: auto`, which in Edge ends the root's `none`.
        className: cn("flex h-full min-h-0 flex-1 flex-col touch:select-none", className),
        children: (
          <SelectionPopoverContentContext value={contentContextValue}>
            {children}
          </SelectionPopoverContentContext>
        ),
      },
      props,
    ),
    render,
    state: {
      slot: "selection-popover-content",
      open,
      dragging: isDragging,
    },
  })

  if (!anchor) {
    return null
  }

  const resolvedFinalFocus = finalFocus ?? (triggerElement ? { current: triggerElement } : false)

  return (
    <DialogPrimitive.Portal container={container}>
      <DialogPrimitive.Popup
        ref={popupRef}
        className={cn(
          "pointer-events-none fixed inset-0 focus:outline-none",
          SELECTION_CONTENT_OVERLAY_LAYERS.popover,
        )}
        // Base UI does this for a touch, but doesn't know of the one that opened it. It would focus
        // the first button, and Firefox scroll the page to that, still under the keyboard.
        initialFocus={isPhoneOrTabletBrowser() ? popupRef : undefined}
        finalFocus={resolvedFinalFocus}
        style={unseen.bottom > 0 ? { bottom: unseen.bottom / scale } : undefined}
      >
        <SelectionPopoverShell
          rndRef={rndRef}
          scale={scale}
          unseen={unseen}
          isDragging={isDragging}
          position={position}
          defaultLayout={defaultLayout}
          minWidth={minWidth}
          minHeight={minHeight}
          handleDragStart={handleDragStart}
          handleDrag={handleDrag}
          handleDragStop={handleDragStop}
          handleResizeStop={handleResizeStop}
          handleWheel={handleWheel}
          handlePointerDown={handlePointerDown}
          maxHeight={maxHeight}
        >
          {shell}
        </SelectionPopoverShell>
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  )
}

function SelectionPopoverHeader({
  children,
  className,
  render,
  ...props
}: useRender.ComponentProps<"div"> & React.ComponentProps<"div">) {
  const { isDragging } = useSelectionPopoverContentContext()

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(
          `${SELECTION_POPOVER_DRAG_HANDLE_CLASS} group relative flex items-center justify-between gap-3 px-4 py-2 select-none hover:cursor-grab active:cursor-grabbing touch:touch-none`,
          className,
        ),
        children: (
          <>
            <div
              className={cn(
                "absolute top-0 left-1/2 -translate-x-1/2 p-1 transition-all duration-200",
                isDragging ? "opacity-100" : "opacity-0 group-hover:opacity-100",
              )}
            >
              <IconGripHorizontal className="size-4" />
            </div>
            {children}
          </>
        ),
      },
      props,
    ),
    render,
    state: {
      slot: "selection-popover-header",
      dragging: isDragging,
    },
  })
}

function SelectionPopoverBody({
  className,
  render,
  ref: forwardedRef,
  ...props
}: useRender.ComponentProps<"div"> &
  React.ComponentProps<"div"> & {
    ref?: React.Ref<HTMLDivElement>
  }) {
  const { setBodyElement } = useSelectionPopoverContentContext()

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn("min-h-0 flex-1 overflow-y-auto", className),
      },
      props,
    ),
    ref: forwardedRef ? [forwardedRef, setBodyElement] : setBodyElement,
    render,
    state: {
      slot: "selection-popover-body",
    },
  })
}

function SelectionPopoverFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("flex items-center gap-2 px-4 py-2", className)} {...props} />
}

function SelectionPopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <DialogPrimitive.Title className={cn("text-base font-semibold", className)} {...props} />
}

function SelectionPopoverDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <DialogPrimitive.Description
      className={cn("text-sm text-zinc-600 dark:text-zinc-400", className)}
      {...props}
    />
  )
}

function SelectionPopoverPin({
  children,
  className,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { pinned, setPinned } = useSelectionPopoverRootContext()
  const togglePinned = React.useCallback(() => {
    setPinned((prev) => !prev)
  }, [setPinned])
  const label = pinned ? "Unpin popover" : "Pin popover"

  return (
    <Button
      variant="ghost-secondary"
      size="icon-sm"
      className={className}
      onClick={togglePinned}
      aria-label={label}
      aria-pressed={pinned}
      title={label}
      data-rf-no-drag
      {...props}
    >
      {children ?? (
        <>
          {pinned ? <IconPinnedFilled /> : <IconPin />}
          <span className="sr-only">{label}</span>
        </>
      )}
    </Button>
  )
}

function SelectionPopoverClose({
  children,
  className,
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <DialogPrimitive.Close
      render={
        <Button variant="ghost-secondary" size="icon-sm" className={className} data-rf-no-drag />
      }
      {...props}
    >
      {children ?? (
        <>
          <IconX />
          <span className="sr-only">Close</span>
        </>
      )}
    </DialogPrimitive.Close>
  )
}

const SelectionPopover = {
  Root: SelectionPopoverRoot,
  Trigger: SelectionPopoverTrigger,
  Content: SelectionPopoverContent,
  Header: SelectionPopoverHeader,
  Body: SelectionPopoverBody,
  Footer: SelectionPopoverFooter,
  Title: SelectionPopoverTitle,
  Description: SelectionPopoverDescription,
  Pin: SelectionPopoverPin,
  Close: SelectionPopoverClose,
} as const

export type { SelectionPopoverActions, SelectionPopoverPosition }

export {
  SelectionPopover,
  SelectionPopoverBody,
  SelectionPopoverClose,
  SelectionPopoverContent,
  SelectionPopoverDescription,
  SelectionPopoverFooter,
  SelectionPopoverHeader,
  SelectionPopoverPin,
  SelectionPopoverRoot,
  SelectionPopoverTitle,
  SelectionPopoverTrigger,
}
