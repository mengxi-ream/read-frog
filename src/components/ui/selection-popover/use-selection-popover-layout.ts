import type { Rnd } from "react-rnd"
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { match } from "ts-pattern"
import { readInPagePanelLeft } from "@/utils/in-page-panel"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"

interface Position {
  x: number
  y: number
}

interface Size {
  width: number
  height: number
}

type PopoverRect = Pick<DOMRect, "left" | "top" | "right" | "bottom" | "width" | "height">

type VerticalLayoutMemory = { mode: "top"; offset: number } | { mode: "bottom"; offset: number }

interface LayoutMemory {
  x: number | null
  vertical: VerticalLayoutMemory | null
  manualSize: Size | null
}

/**
 * Where a window on screen is, and the layout it keeps to as the viewport and
 * its content change: what a pinned window hands the next one to open there.
 * `rect` is in the units Rnd lays the window out in, not on-screen pixels.
 */
export interface SelectionPopoverPlace {
  rect: Position & Size
  layout: LayoutMemory
}

interface UseSelectionPopoverLayoutOptions {
  anchor: (Position & { above?: boolean }) | null
  isVisible: boolean
  /** A pinned window's place, which the window opens in instead of at `anchor`. */
  startPlace?: SelectionPopoverPlace | null
}

interface UseSelectionPopoverLayoutResult {
  rndRef: React.RefObject<Rnd | null>
  /** Screen pixels per CSS pixel of the popover, for Rnd's `scale`. */
  scale: number
  isDragging: boolean
  position: Position
  defaultLayout: Position & { width: number; height: number | "auto" }
  minWidth: number
  minHeight: number
  handleDragStart: () => void
  handleDrag: (position: Position) => void
  handleDragStop: (position: Position) => void
  handleResizeStop: (element: HTMLElement, position: Position) => void
  handleWheel: (event: React.WheelEvent<HTMLElement>) => void
  handlePointerDown: (event: React.PointerEvent<HTMLElement>) => void
  /**
   * On a phone: how much of the page's window is off its screen at the top and the bottom, under
   * the keyboard or because the reader zoomed in.
   */
  unseen: { top: number; bottom: number }
  /** The window's place now, or null while it is not on screen. */
  readPlace: () => SelectionPopoverPlace | null
  /** Whether it stays at the bottom of the screen as it grows: not once it is dragged away. */
  holdsBottomEdge: () => boolean
}

const DEFAULT_WIDTH = 500
const MIN_WIDTH = 320
const MIN_HEIGHT = 180
const BOTTOM_EDGE_TOLERANCE = 1

export const SELECTION_POPOVER_DRAG_HANDLE_CLASS = "rf-selection-popover-drag-handle"
export const SELECTION_POPOVER_NO_DRAG_SELECTOR =
  'button, input, textarea, select, option, a, [role="button"], [data-rf-no-drag="true"]'
export const SELECTION_POPOVER_RESIZE_HANDLES_CLASS = "rf-selection-popover-resize-handles"
export const SELECTION_POPOVER_RESIZE_HANDLES = {
  top: true,
  right: true,
  bottom: true,
  left: true,
  topRight: true,
  bottomRight: true,
  bottomLeft: true,
  topLeft: true,
} as const

export const SELECTION_POPOVER_RESIZE_HANDLE_STYLES = {
  top: { top: -5, height: 10, left: 8, right: 8 },
  right: { right: -5, width: 10, top: 8, bottom: 8 },
  bottom: { bottom: -5, height: 10, left: 8, right: 8 },
  left: { left: -5, width: 10, top: 8, bottom: 8 },
  topRight: { top: -6, right: -6, width: 14, height: 14 },
  bottomRight: { bottom: -6, right: -6, width: 14, height: 14 },
  bottomLeft: { bottom: -6, left: -6, width: 14, height: 14 },
  topLeft: { top: -6, left: -6, width: 14, height: 14 },
} as const

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

/**
 * How many screen pixels one CSS pixel of the popover covers: not 1 on a page
 * that zooms <html> or <body> with CSS `zoom`, which the popover, mounted under
 * <body>, takes on too. Rnd gets it as `scale`, its documented prop for a
 * scaled canvas, and this layout works in the same units: the popover's own CSS
 * pixels. The viewport, on-screen rects and anchors are in screen pixels, so
 * they are divided by it as they are read.
 */
export function getPageScale() {
  const zoom = document.body?.currentCSSZoom
  return typeof zoom === "number" && zoom > 0 ? zoom : 1
}

/**
 * On a phone a window comes up from the middle of the screen's bottom, whatever its anchor. Not in a
 * frame, whose bottom can be far off the screen.
 */
export function opensFromBottom() {
  return isPhoneOrTabletBrowser() && window.top === window
}

/**
 * What a phone's keyboard leaves of the window. `innerHeight` stays the same in Edge, whose keyboard
 * only shrinks the visual viewport. Null zoomed in, where that one is small for another reason.
 */
function getViewportOverKeyboard() {
  const viewport = window.visualViewport
  if (!opensFromBottom() || !viewport || viewport.scale > 1.01) return null
  if (viewport.scale > 0.99) return viewport
  // A page made for computers rests below 1, and Firefox zooms in on the field from there. What
  // shows keeps the shape of the window then, unless a keyboard has part of its height.
  const heightZoomedOut = viewport.height * (window.innerWidth / viewport.width)
  return heightZoomedOut < window.innerHeight * 0.98 ? viewport : null
}

export function isKeyboardOverPage() {
  const viewport = getViewportOverKeyboard()
  return viewport !== null && viewport.height < window.innerHeight - 1
}

/**
 * What the screen shows of the page's window: on a phone not all of it with the keyboard up, or
 * zoomed in.
 */
export function getSeenRect() {
  const { innerWidth, innerHeight, visualViewport } = window
  if (!opensFromBottom() || !visualViewport) {
    return { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
  }
  const { offsetLeft, offsetTop, width, height } = visualViewport
  return {
    left: Math.max(0, offsetLeft),
    top: Math.max(0, offsetTop),
    right: Math.min(innerWidth, offsetLeft + width),
    bottom: Math.min(innerHeight, offsetTop + height),
  }
}

function getUnseen() {
  const { top, bottom } = getSeenRect()
  return { top, bottom: window.innerHeight - bottom }
}

/** Up to the side panel in the page while it is open, which would cover the rest. */
function getViewportWidth() {
  return (readInPagePanelLeft() ?? window.innerWidth) / getPageScale()
}

function getViewportHeight() {
  return getSeenRect().bottom / getPageScale()
}

function getViewportMaxWidth() {
  return Math.max(getViewportWidth(), 0)
}

function getViewportMaxHeight() {
  return Math.max(getViewportHeight(), 0)
}

function getEffectiveMinWidth(maxWidth: number) {
  return Math.min(MIN_WIDTH, Math.max(maxWidth, 1))
}

function getEffectiveMinHeight(maxHeight: number) {
  return Math.min(MIN_HEIGHT, Math.max(maxHeight, 1))
}

function getInitialWidth(maxWidth: number) {
  if (maxWidth <= 0) return DEFAULT_WIDTH
  if (!opensFromBottom()) return Math.min(DEFAULT_WIDTH, maxWidth)
  const { left, right } = getSeenRect()
  return Math.min(DEFAULT_WIDTH, maxWidth, Math.max((right - left) / getPageScale(), MIN_WIDTH))
}

function getInitialPosition(anchor: Position | null) {
  const maxWidth = getViewportMaxWidth()
  const initialWidth = getInitialWidth(maxWidth)
  const maxX = Math.max(0, getViewportWidth() - initialWidth)
  const maxY = Math.max(0, getViewportHeight())
  const scale = getPageScale()

  if (opensFromBottom()) {
    const { left, right } = getSeenRect()
    const beside = Math.max(0, (right - left) / scale - initialWidth) / 2
    return { x: keepSeen(left / scale + beside, initialWidth), y: maxY }
  }
  return {
    x: clamp((anchor?.x ?? 0) / scale, 0, maxX),
    y: clamp((anchor?.y ?? 0) / scale, 0, maxY),
  }
}

/**
 * On a phone zoomed in, a window wider than what the screen shows can stand anywhere that leaves no
 * part of the screen's width without it: the reader moves the page under the screen to see its ends.
 */
function keepSeen(x: number, width: number) {
  const { left, right } = getSeenRect()
  const scale = getPageScale()
  const ends = [left / scale, right / scale - width]
  return clamp(
    clamp(x, Math.min(...ends), Math.max(...ends)),
    0,
    Math.max(getViewportWidth() - width, 0),
  )
}

function getBoundedPosition(x: number, y: number, width: number, height: number) {
  const maxX = Math.max(getViewportWidth() - width, 0)
  const maxY = Math.max(getViewportHeight() - height, 0)

  return {
    x: opensFromBottom() ? keepSeen(x, width) : clamp(x, 0, maxX),
    y: clamp(y, Math.min(getSeenRect().top / getPageScale(), maxY), maxY),
  }
}

function getViewportAxisLayout(
  preferredOffset: number,
  preferredSize: number,
  viewportSize: number,
) {
  const size = Math.min(preferredSize, viewportSize)
  const maxOffset = Math.max(viewportSize - size, 0)

  return {
    offset: clamp(preferredOffset, 0, maxOffset),
    size,
  }
}

function createTopVerticalLayoutMemory(offset: number): VerticalLayoutMemory {
  return {
    mode: "top",
    offset: Math.max(offset, 0),
  }
}

function isAtViewportBottom(bottom: number) {
  return bottom >= getViewportHeight() - BOTTOM_EDGE_TOLERANCE
}

function getVerticalLayoutMemoryForPosition(top: number, height: number): VerticalLayoutMemory {
  const bottomGap = getViewportHeight() - (top + height)

  if (bottomGap <= BOTTOM_EDGE_TOLERANCE) {
    return {
      mode: "bottom",
      offset: Math.max(bottomGap, 0),
    }
  }

  return createTopVerticalLayoutMemory(top)
}

function getBottomAnchoredLayoutMemory(rect: PopoverRect): VerticalLayoutMemory | null {
  if (!isAtViewportBottom(rect.bottom)) {
    return null
  }

  return {
    mode: "bottom",
    offset: Math.max(getViewportHeight() - rect.bottom, 0),
  }
}

function getViewportVerticalLayout(
  preferredLayout: VerticalLayoutMemory,
  preferredSize: number,
  viewportSize: number,
) {
  const size = Math.min(preferredSize, viewportSize)
  const maxOffset = Math.max(viewportSize - size, 0)
  const preferredOffset =
    preferredLayout.mode === "bottom"
      ? viewportSize - size - preferredLayout.offset
      : preferredLayout.offset

  return {
    offset: clamp(preferredOffset, 0, maxOffset),
    size,
  }
}

/** The popover's rect in its own CSS pixels, the units Rnd lays it out in. */
function getPopoverRect(rndRef: React.RefObject<Rnd | null>) {
  const element = rndRef.current?.getSelfElement()
  if (!element) {
    return null
  }

  const scale = getPageScale()
  const { left, top, right, bottom, width, height } = element.getBoundingClientRect()
  return {
    element,
    rect: {
      left: left / scale,
      top: top / scale,
      right: right / scale,
      bottom: bottom / scale,
      width: width / scale,
      height: height / scale,
    },
  }
}

export function useSelectionPopoverLayout({
  anchor,
  isVisible,
  startPlace = null,
}: UseSelectionPopoverLayoutOptions): UseSelectionPopoverLayoutResult {
  const rndRef = useRef<Rnd | null>(null)
  const resizeFrameRef = useRef<number | null>(null)
  const resizeObserverFrameRef = useRef<number | null>(null)
  const resizeObserverRef = useRef<ResizeObserver | null>(null)
  const observedElementRef = useRef<HTMLElement | null>(null)
  const preferredLayoutRef = useRef<LayoutMemory>({
    x: null,
    vertical: null,
    manualSize: null,
  })
  const suppressResizeObserverRef = useRef(false)
  const isDraggingRef = useRef(false)
  /** The position the window was last laid out at, as given to Rnd. */
  const shownPositionRef = useRef<Position | null>(null)
  const [position, setPosition] = useState<Position | null>(null)
  const [isDragging, setDragging] = useReducer((_state: boolean, next: boolean) => next, false)
  const scale = getPageScale()
  /** The page's zoom when the popover last rendered, which is what Rnd has. */
  const renderedScaleRef = useRef(scale)
  const [, renderAgain] = useReducer((count: number) => count + 1, 0)
  const [unseen, setUnseen] = useState(getUnseen)

  const cancelScheduledViewportLayout = useCallback(() => {
    if (resizeFrameRef.current === null) {
      return
    }

    cancelAnimationFrame(resizeFrameRef.current)
    resizeFrameRef.current = null
  }, [])

  const disconnectResizeObserver = useCallback(() => {
    if (resizeObserverFrameRef.current !== null) {
      cancelAnimationFrame(resizeObserverFrameRef.current)
      resizeObserverFrameRef.current = null
    }

    resizeObserverRef.current?.disconnect()
    observedElementRef.current = null
  }, [])

  const resetLayoutState = useCallback(() => {
    preferredLayoutRef.current = {
      x: null,
      vertical: null,
      manualSize: null,
    }
    suppressResizeObserverRef.current = false
    isDraggingRef.current = false
    // eslint-disable-next-line react/set-state-in-effect
    setPosition(null)
    setDragging(false)
  }, [])

  const updatePositionState = useCallback(
    (nextPosition: Position, currentRect: PopoverRect, immediate = false) => {
      if (nextPosition.x !== currentRect.left || nextPosition.y !== currentRect.top) {
        if (immediate) {
          // ResizeObserver fires after layout; flush to avoid a visible overflow frame.
          // eslint-disable-next-line react/dom-no-flush-sync
          flushSync(() => {
            setPosition(nextPosition)
          })
          return
        }

        setPosition(nextPosition)
        return
      }

      // Already there, as when it first opens: keep the place all the same, so
      // a later render doesn't work it out again from the anchor, which would
      // move it once the page's zoom has changed.
      setPosition((current) => current ?? nextPosition)
    },
    [],
  )

  const syncPreferredPositionFromElement = useCallback(() => {
    const popoverRect = getPopoverRect(rndRef)
    if (!popoverRect) {
      return
    }

    preferredLayoutRef.current.x = popoverRect.rect.left
    preferredLayoutRef.current.vertical = createTopVerticalLayoutMemory(popoverRect.rect.top)
  }, [])

  // Read in the units Rnd lays the window out in: the position given to it and
  // the element's offset size, as a resize is measured. On-screen sizes are
  // larger on a page that scales <html> or <body>, and handed on as layout
  // sizes they would grow the window by that scale at every handoff.
  const readPlace = useCallback((): SelectionPopoverPlace | null => {
    const element = rndRef.current?.getSelfElement()
    const shownPosition = shownPositionRef.current
    if (!element || !shownPosition) {
      return null
    }

    const { x, vertical, manualSize } = preferredLayoutRef.current
    return {
      rect: { ...shownPosition, width: element.offsetWidth, height: element.offsetHeight },
      layout: {
        x: x ?? shownPosition.x,
        vertical: vertical ?? createTopVerticalLayoutMemory(shownPosition.y),
        manualSize,
      },
    }
  }, [])

  const holdsBottomEdge = useCallback(
    () => !isDraggingRef.current && preferredLayoutRef.current.vertical?.mode === "bottom",
    [],
  )

  const clampCurrentPositionToViewport = useCallback(() => {
    const popoverRect = getPopoverRect(rndRef)
    if (!popoverRect) {
      return
    }

    const nextPosition = getBoundedPosition(
      popoverRect.rect.left,
      popoverRect.rect.top,
      popoverRect.rect.width,
      popoverRect.rect.height,
    )

    updatePositionState(nextPosition, popoverRect.rect)
  }, [updatePositionState])

  const handleDrag = useCallback(
    (dragPosition: Position) => {
      const popoverRect = getPopoverRect(rndRef)
      if (!popoverRect) {
        return
      }

      const nextPosition = getBoundedPosition(
        dragPosition.x,
        dragPosition.y,
        popoverRect.rect.width,
        popoverRect.rect.height,
      )

      if (nextPosition.x !== position?.x || nextPosition.y !== position?.y) {
        setPosition(nextPosition)
      }
    },
    [position?.x, position?.y],
  )

  const applyViewportLayout = useCallback(
    (options?: { immediate?: boolean }) => {
      if (isDraggingRef.current) {
        return
      }

      const popoverRect = getPopoverRect(rndRef)
      if (!popoverRect) {
        return
      }

      if (preferredLayoutRef.current.x === null) {
        preferredLayoutRef.current.x = popoverRect.rect.left
      }

      if (!preferredLayoutRef.current.vertical) {
        preferredLayoutRef.current.vertical = createTopVerticalLayoutMemory(popoverRect.rect.top)
      }

      const preferredX = preferredLayoutRef.current.x ?? popoverRect.rect.left
      // A remembered bottom edge wins, so a popover opened above its anchor
      // keeps growing upward from there rather than being pinned to the
      // viewport bottom.
      const preferredVertical = match(preferredLayoutRef.current.vertical)
        .with({ mode: "bottom" }, (bottom) => bottom)
        .otherwise((top) => getBottomAnchoredLayoutMemory(popoverRect.rect) ?? top)
      const manualSize = preferredLayoutRef.current.manualSize
      const preferredWidth = manualSize?.width ?? popoverRect.rect.width
      const preferredHeight = manualSize?.height ?? popoverRect.rect.height

      const nextHorizontal = getViewportAxisLayout(preferredX, preferredWidth, getViewportWidth())
      const nextVertical = getViewportVerticalLayout(
        preferredVertical,
        preferredHeight,
        getViewportHeight(),
      )

      if (
        manualSize &&
        (nextHorizontal.size !== popoverRect.rect.width ||
          nextVertical.size !== popoverRect.rect.height)
      ) {
        suppressResizeObserverRef.current = true
        rndRef.current?.updateSize({
          width: nextHorizontal.size,
          height: nextVertical.size,
        })
        requestAnimationFrame(() => {
          suppressResizeObserverRef.current = false
        })
      }

      const nextPosition = getBoundedPosition(
        nextHorizontal.offset,
        nextVertical.offset,
        nextHorizontal.size,
        nextVertical.size,
      )

      updatePositionState(nextPosition, popoverRect.rect, options?.immediate)
    },
    [updatePositionState],
  )

  const scheduleViewportLayout = useCallback(() => {
    if (resizeFrameRef.current !== null) {
      return
    }

    resizeFrameRef.current = requestAnimationFrame(() => {
      resizeFrameRef.current = null
      setUnseen((current) => {
        const next = getUnseen()
        return next.top === current.top && next.bottom === current.bottom ? current : next
      })

      if (isDraggingRef.current) {
        clampCurrentPositionToViewport()
        return
      }

      applyViewportLayout()
    })
  }, [applyViewportLayout, clampCurrentPositionToViewport])

  const ensureResizeObserver = useCallback(() => {
    if (!isVisible || typeof ResizeObserver === "undefined") {
      return
    }

    const popoverRect = getPopoverRect(rndRef)
    if (!popoverRect) {
      if (resizeObserverFrameRef.current !== null) {
        return
      }

      resizeObserverFrameRef.current = requestAnimationFrame(() => {
        resizeObserverFrameRef.current = null
        // oxlint-disable-next-line react/immutability -- the callback retries itself; it cannot appear in its own dependency list
        ensureResizeObserver()
      })
      return
    }

    if (observedElementRef.current === popoverRect.element) {
      return
    }

    resizeObserverRef.current?.disconnect()
    if (!resizeObserverRef.current) {
      resizeObserverRef.current = new ResizeObserver(() => {
        if (suppressResizeObserverRef.current) {
          return
        }

        if (isDraggingRef.current) {
          return
        }

        if (!preferredLayoutRef.current.manualSize) {
          const currentPopoverRect = getPopoverRect(rndRef)
          // Content grows the popover downward, so one held by its bottom edge
          // (or pushed past the viewport) moves back before that frame paints.
          if (
            preferredLayoutRef.current.vertical?.mode === "bottom" ||
            (currentPopoverRect?.rect.bottom ?? 0) > getViewportHeight() + BOTTOM_EDGE_TOLERANCE
          ) {
            cancelScheduledViewportLayout()
            applyViewportLayout({ immediate: true })
            return
          }

          scheduleViewportLayout()
        }
      })
    }

    resizeObserverRef.current.observe(popoverRect.element)
    observedElementRef.current = popoverRect.element
    // oxlint-disable-next-line react/memo-dependencies -- the callback retries itself; it cannot appear in its own dependency list
  }, [applyViewportLayout, cancelScheduledViewportLayout, isVisible, scheduleViewportLayout])

  const handleDragStart = useCallback(() => {
    isDraggingRef.current = true
    cancelScheduledViewportLayout()
    setDragging(true)
  }, [cancelScheduledViewportLayout])

  const handleDragStop = useCallback(
    (stoppedPosition: Position) => {
      isDraggingRef.current = false
      setDragging(false)

      const popoverRect = getPopoverRect(rndRef)
      const nextPosition = getBoundedPosition(
        stoppedPosition.x,
        stoppedPosition.y,
        popoverRect?.rect.width ?? 0,
        popoverRect?.rect.height ?? 0,
      )

      preferredLayoutRef.current.x = nextPosition.x
      preferredLayoutRef.current.vertical = getVerticalLayoutMemoryForPosition(
        nextPosition.y,
        popoverRect?.rect.height ?? 0,
      )
      setPosition(nextPosition)
      scheduleViewportLayout()
    },
    [scheduleViewportLayout],
  )

  const handleResizeStop = useCallback(
    (element: HTMLElement, resizedPosition: Position) => {
      const manualSize = {
        width: element.offsetWidth,
        height: element.offsetHeight,
      }
      const nextPosition = getBoundedPosition(
        resizedPosition.x,
        resizedPosition.y,
        manualSize.width,
        manualSize.height,
      )

      preferredLayoutRef.current.x = nextPosition.x
      preferredLayoutRef.current.vertical = getVerticalLayoutMemoryForPosition(
        nextPosition.y,
        manualSize.height,
      )
      preferredLayoutRef.current.manualSize = manualSize

      setPosition(nextPosition)
      rndRef.current?.updateSize(manualSize)
      scheduleViewportLayout()
    },
    [scheduleViewportLayout],
  )

  const handleWheel = useCallback((event: React.WheelEvent<HTMLElement>) => {
    event.stopPropagation()
  }, [])

  // Drags and resizes follow mouse events on this document, but an iframe under
  // the cursor takes them instead: the readfrog.app ebook reader shows the book
  // in one, so a popover that lagged the cursor onto the book while streaming
  // stopped following it. Capturing the pointer keeps the events on the popover.
  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !(event.target instanceof Element)) {
      return
    }

    // Rnd reads `scale` as a drag or resize starts, in the mousedown that
    // follows. A page can change its zoom while the popover sits open without
    // rendering it, so render it again first; React does so before mousedown.
    if (getPageScale() !== renderedScaleRef.current) {
      renderAgain()
    }

    const popover = event.currentTarget
    const handle =
      event.target.closest(`.${SELECTION_POPOVER_RESIZE_HANDLES_CLASS} > *`) ??
      event.target.closest(`.${SELECTION_POPOVER_DRAG_HANDLE_CLASS}`)
    if (!handle || !popover.contains(handle)) {
      return
    }

    // Mirrors the drag's `cancel` selector, which leaves header buttons clickable.
    const noDrag = event.target.closest(SELECTION_POPOVER_NO_DRAG_SELECTOR)
    if (noDrag && popover.contains(noDrag)) {
      return
    }

    handle.setPointerCapture(event.pointerId)
  }, [])

  useEffect(() => {
    if (isVisible) {
      return
    }

    cancelScheduledViewportLayout()
    disconnectResizeObserver()
    // oxlint-disable-next-line react/set-state-in-effect -- resets layout state when the popover closes
    resetLayoutState()
  }, [cancelScheduledViewportLayout, disconnectResizeObserver, isVisible, resetLayoutState])

  // Opened in a pinned window's place, the window keeps to that window's layout
  // too: its offsets, which edge it holds, and the size the reader gave it.
  // Taken once as it shows, so its own moves count from then on.
  useLayoutEffect(() => {
    if (!isVisible || !startPlace) {
      return
    }

    preferredLayoutRef.current = { ...startPlace.layout }
  }, [isVisible, startPlace])

  useLayoutEffect(() => {
    if (!isVisible) {
      return
    }

    ensureResizeObserver()
    scheduleViewportLayout()
    if (startPlace) {
      return
    }
    if (opensFromBottom()) {
      preferredLayoutRef.current.vertical = { mode: "bottom", offset: 0 }
    } else if (anchor?.above) {
      preferredLayoutRef.current.vertical = {
        mode: "bottom",
        offset: Math.max(getViewportHeight() - anchor.y / getPageScale(), 0),
      }
    } else {
      requestAnimationFrame(syncPreferredPositionFromElement)
    }
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the dependencies are re-run triggers, not values the effect body reads
    anchor,
    ensureResizeObserver,
    isVisible,
    scheduleViewportLayout,
    startPlace,
    syncPreferredPositionFromElement,
  ])

  useEffect(() => {
    if (!isVisible) {
      return undefined
    }

    const handleWindowResize = () => {
      scheduleViewportLayout()
    }

    window.addEventListener("resize", handleWindowResize)
    if (opensFromBottom()) {
      window.visualViewport?.addEventListener("resize", handleWindowResize)
      // Firefox moves down what is on the screen as its keyboard comes up, to show the field.
      window.visualViewport?.addEventListener("scroll", handleWindowResize)
    }
    return () => {
      window.removeEventListener("resize", handleWindowResize)
      window.visualViewport?.removeEventListener("resize", handleWindowResize)
      window.visualViewport?.removeEventListener("scroll", handleWindowResize)
    }
  }, [isVisible, scheduleViewportLayout])

  useEffect(() => {
    return () => {
      cancelScheduledViewportLayout()
      disconnectResizeObserver()
    }
  }, [cancelScheduledViewportLayout, disconnectResizeObserver])

  const initialPosition = startPlace
    ? { x: startPlace.rect.x, y: startPlace.rect.y }
    : getInitialPosition(anchor)
  const shownPosition = position ?? initialPosition

  useLayoutEffect(() => {
    shownPositionRef.current = shownPosition
    renderedScaleRef.current = scale
  })

  return {
    rndRef,
    scale,
    isDragging,
    position: shownPosition,
    defaultLayout: startPlace
      ? {
          ...initialPosition,
          width: startPlace.rect.width,
          height: startPlace.layout.manualSize ? startPlace.rect.height : "auto",
        }
      : {
          ...initialPosition,
          width: getInitialWidth(getViewportMaxWidth()),
          height: "auto",
        },
    minWidth: getEffectiveMinWidth(getViewportMaxWidth()),
    minHeight: getEffectiveMinHeight(getViewportMaxHeight()),
    handleDragStart,
    handleDrag,
    handleDragStop,
    handleResizeStop,
    handleWheel,
    handlePointerDown,
    unseen,
    readPlace,
    holdsBottomEdge,
  }
}
