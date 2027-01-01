import type {
  EbookBridgeSelectionDirection,
  EbookBridgeSelectionPayload,
} from "@read-frog/definitions"
import type { BlockSpan } from "../annotation/word-at-point"
import type { SelectionSnapshot } from "../utils"
import type { ModalDialogHostController } from "./modal-dialog-host"
import type { SelectionVerticalBounds, ViewportRect } from "./positioning"
import type { DeferredSelectionOpenDetail } from "@/utils/constants/selection"
import type { SettledSelection } from "@/utils/finger-selection"
import { atom, useAtom, useAtomValue, useSetAtom } from "jotai"
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react"
import { dismissSelectionPopover, readPinnedWindowTop } from "@/components/ui/selection-popover"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { peekAnnotationController } from "@/utils/annotate"
import { getBlockText, offsetsToRange } from "@/utils/annotate/text-offsets"
import { configAtom } from "@/utils/atoms/config"
import { controlVisibilityAtoms } from "@/utils/atoms/control-visibility"
import { NOTRANSLATE_CLASS } from "@/utils/constants/dom-labels"
import {
  DEFERRED_SELECTION_OPEN_EVENT,
  EXTERNAL_SELECTION_CLEAR_EVENT,
  EXTERNAL_SELECTION_OPEN_EVENT,
  MARGIN,
  SELECTION_TOOLBAR_READY_EVENT,
} from "@/utils/constants/selection"
import {
  SELECTION_CONTENT_OVERLAY_LAYERS,
  SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE,
} from "@/utils/constants/selection-overlay-layers"
import { getDeepActiveElement } from "@/utils/dom/active-element"
import { watchFingerSelection } from "@/utils/finger-selection"
import { getEbookNoteOrigin } from "@/utils/note-origin"
import { markPagePanelOpen, usePagePanelOpen } from "@/utils/page-panels"
import {
  getSelectionToolbarItems,
  hasSelectionToolbarMoreMenu,
} from "@/utils/selection-toolbar-items"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { cn } from "@/utils/styles/utils"
import { urlMatchesPattern } from "@/utils/url-pattern"
import { startFingerPen } from "../annotation/finger-pen"
import { useAnnotation } from "../annotation/provider"
import {
  ANNOTATE_REVEAL_WIDTH_PX,
  AnnotateButton,
  AnnotateReveal,
  useAnnotateReveal,
} from "../annotation/toolbar-slot"
import { clearPageSelection } from "../clear-page-selection"
import { useSelectionSurface } from "../selection-surface"
import {
  buildContextSnapshot,
  createRangeSnapshot,
  isInReadFrogUi,
  normalizeSelectedText,
  readPageText,
  readSelectionSnapshot,
} from "../utils"
import {
  clearSelectionStateAtom,
  createSelectionSession,
  isSelectionToolbarHiddenUntilReloadAtom,
  isSelectionToolbarOpenAtom,
  setSelectionStateAtom,
} from "./atoms"
import { CloseButton, DropEvent } from "./close-button"
import { createModalDialogHostController } from "./modal-dialog-host"
import { SelectionToolbarMoreMenu } from "./more-menu"
import { SelectionToolbarPinnedItems } from "./pinned-items"
import {
  collectSelectionScrollTargets,
  createSelectionAnchorTracker,
  getPhoneToolbarPosition,
  getSelectionDirection,
  getToolbarViewportPosition,
  getViewportRect,
  measureSelectionAnchor,
  SelectionDirection,
  viewportPointToHostPoint,
} from "./positioning"
import { trackTextBoxSelection } from "./text-box-bounds"

const EXTERNAL_SELECTION_DIRECTION_MAP: Record<EbookBridgeSelectionDirection, SelectionDirection> =
  {
    "top-left": SelectionDirection.TOP_LEFT,
    "top-right": SelectionDirection.TOP_RIGHT,
    "bottom-left": SelectionDirection.BOTTOM_LEFT,
    "bottom-right": SelectionDirection.BOTTOM_RIGHT,
  }

const SELECTION_GUARD_INTERACTIVE_SELECTOR = [
  "button",
  '[role="button"]',
  "a[href]",
  "input",
  "textarea",
  "select",
  "summary",
  "video",
].join(", ")

/** A pinned window stays at the bottom of a phone's screen as the next words are selected. */
function aboveOpenWindow(viewport: ViewportRect): ViewportRect {
  const windowTop = readPinnedWindowTop()
  if (windowTop === null || windowTop < viewport.top + viewport.height / 4) return viewport
  const bottom = Math.min(viewport.bottom, windowTop)
  return { ...viewport, bottom, height: bottom - viewport.top }
}

const SELECTION_OVERLAY_ROOT_SELECTOR = `[${SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE}]`

// The side panel has no page to reload: its toolbar is never hidden until then.
const NOT_HIDDEN_UNTIL_RELOAD_ATOM = atom(false)

function getInteractiveGuardTarget(event: MouseEvent) {
  const eventPath = event.composedPath()

  for (const node of eventPath) {
    if (!(node instanceof Element)) {
      continue
    }

    if (node.matches(SELECTION_GUARD_INTERACTIVE_SELECTOR)) {
      return node
    }

    const closestInteractive = node.closest(SELECTION_GUARD_INTERACTIVE_SELECTOR)
    if (closestInteractive) {
      return closestInteractive
    }
  }

  if (!(event.target instanceof Element)) {
    return null
  }

  if (event.target.matches(SELECTION_GUARD_INTERACTIVE_SELECTOR)) {
    return event.target
  }

  return event.target.closest(SELECTION_GUARD_INTERACTIVE_SELECTOR)
}

function getSelectionOverlayShadowRoot(overlayContainer: HTMLElement | null) {
  const root = overlayContainer?.getRootNode()
  return root instanceof ShadowRoot ? root : null
}

function getNearestSelectionOverlayElement(node: Node | null) {
  let current: Node | null = node

  while (current) {
    if (current instanceof Element) {
      return current
    }

    const root = current.getRootNode()
    current = current.parentNode ?? (root instanceof ShadowRoot ? root.host : null)
  }

  return null
}

function isNodeDirectlyInsideSelectionOverlay(
  node: Node,
  overlayContainer: HTMLElement | null,
  overlayShadowRoot: ShadowRoot | null,
) {
  if (overlayContainer?.contains(node)) {
    return true
  }

  const overlayElement = getNearestSelectionOverlayElement(node)
  if (overlayElement?.closest(SELECTION_OVERLAY_ROOT_SELECTOR)) {
    return true
  }

  if (!overlayShadowRoot) {
    return false
  }

  return node === overlayShadowRoot || node.getRootNode() === overlayShadowRoot
}

function isNodeInsideSelectionOverlay(
  node: Node | null,
  overlayContainer: HTMLElement | null,
  overlayShadowRoot: ShadowRoot | null,
) {
  // A shadow root nested inside the overlay (a custom action's layout renders
  // in one) hides its nodes from `contains`, `closest` and the root check, so
  // each enclosing shadow host is checked in turn.
  let current = node
  while (current) {
    if (isNodeDirectlyInsideSelectionOverlay(current, overlayContainer, overlayShadowRoot)) {
      return true
    }

    const root = current.getRootNode()
    current = root instanceof ShadowRoot ? root.host : null
  }

  return false
}

function collectSelectionBoundaryNodes(selection: Selection) {
  const boundaryNodes = new Set<Node>()

  if (selection.anchorNode) {
    boundaryNodes.add(selection.anchorNode)
  }

  if (selection.focusNode) {
    boundaryNodes.add(selection.focusNode)
  }

  for (let index = 0; index < selection.rangeCount; index += 1) {
    try {
      const range = selection.getRangeAt(index)
      boundaryNodes.add(range.startContainer)
      boundaryNodes.add(range.endContainer)
    } catch {
      break
    }
  }

  return [...boundaryNodes]
}

function isSelectionInsideSelectionOverlay(
  selection: Selection | null,
  overlayContainer: HTMLElement | null,
  overlayShadowRoot: ShadowRoot | null,
) {
  if (!selection) {
    return false
  }

  return collectSelectionBoundaryNodes(selection).some((node) =>
    isNodeInsideSelectionOverlay(node, overlayContainer, overlayShadowRoot),
  )
}

function isEventInsideSelectionOverlay(
  event: Event,
  overlayContainer: HTMLElement | null,
  overlayShadowRoot: ShadowRoot | null,
) {
  const eventPath = event.composedPath()

  for (const node of eventPath) {
    if (
      node instanceof Node &&
      isNodeInsideSelectionOverlay(node, overlayContainer, overlayShadowRoot)
    ) {
      return true
    }
  }

  return isNodeInsideSelectionOverlay(
    event.target instanceof Node ? event.target : null,
    overlayContainer,
    overlayShadowRoot,
  )
}

export function SelectionToolbar() {
  const tooltipRef = useRef<HTMLDivElement>(null)
  const tooltipContainerRef = useRef<HTMLDivElement>(null)
  const selectionPositionRef = useRef<{ x: number; y: number } | null>(null) // store selection position (base position without direction offset)
  const selectionStartRef = useRef<{ x: number; y: number } | null>(null) // store selection start position
  const selectionDirectionRef = useRef<SelectionDirection>(SelectionDirection.BOTTOM_RIGHT) // store selection direction
  const selectionAnchorTrackerRef = useRef<ReturnType<typeof createSelectionAnchorTracker>>(null)
  // How far the selection reaches up and down, which a toolbar pinned above or
  // below it clears. Remeasured with the anchor; kept while the selection has
  // no geometry, like the anchor.
  const selectionBoundsRef = useRef<SelectionVerticalBounds | null>(null)
  // Measures them for a finger's selection in a text box, which the anchor's ranges can't.
  const readTextBoxBoundsRef = useRef<(() => SelectionVerticalBounds) | null>(null)
  const selectionScrollTargetsRef = useRef<Array<Element | ShadowRoot>>([])
  const modalDialogHostControllerRef = useRef<ModalDialogHostController>(null)
  const isPointerDownInsideOverlayRef = useRef(false)
  const preserveSelectionStateRef = useRef(false)
  const [isSelectionToolbarOpen, setIsSelectionToolbarOpen] = useAtom(isSelectionToolbarOpenAtom)
  const setSelectionState = useSetAtom(setSelectionStateAtom)
  const clearSelectionState = useSetAtom(clearSelectionStateAtom)
  const config = useAtomValue(configAtom)
  const { selectionToolbar } = config
  const placement = selectionToolbar.placement
  const onPage = useSelectionSurface().kind === "page"
  const isPhone = isPhoneOrTabletBrowser()
  const isHiddenUntilReload = useAtomValue(
    onPage ? isSelectionToolbarHiddenUntilReloadAtom : NOT_HIDDEN_UNTIL_RELOAD_ATOM,
  )
  // Hidden from one of its menus or its options page: the toolbar stops opening,
  // and its keys and the context menu still work. Simple mode's switch is what turns
  // all of them off. The side panel is no site: only hiding it on all sites does.
  const { visible, hiddenSites } = useAtomValue(controlVisibilityAtoms.selectionToolbar)
  const isHidden =
    !visible ||
    isHiddenUntilReload ||
    (onPage && hiddenSites.some((pattern) => urlMatchesPattern(window.location.href, pattern)))
  const annotation = useAnnotation()
  // With nothing pinned the toolbar still shows its "more" menu; with nothing
  // shown — and the annotation slot off — there is nothing to show.
  const shownItems = getSelectionToolbarItems(config).filter((item) => item.shown)
  const hasAnyShownItem = shownItems.length > 0 || annotation.enabled
  const hasAnyPinnedItem = shownItems.some((item) => item.pinned)
  // On a phone the menu always has a row of its own, for hiding the toolbar.
  const hasMoreMenu = isPhone || hasSelectionToolbarMoreMenu(config)
  const isSelectionToolbarVisible =
    isSelectionToolbarOpen && selectionToolbar.enabled && !isHidden && hasAnyShownItem
  const reveal = useAnnotateReveal(tooltipRef, isSelectionToolbarVisible)
  // In annotation mode a selection is annotated where it is made; the toolbar
  // never opens for it. Selections in text controls have nothing to annotate.
  const annotateInMode = useEffectEvent((snapshot: SelectionSnapshot, isByFinger: boolean) => {
    if (!annotation.mode) return false
    // A finger has the pen instead (finger-pen.ts).
    if (!snapshot.textControl && !isByFinger) {
      annotation.annotate(
        createSelectionSession(snapshot, buildContextSnapshot(snapshot)),
        ANALYTICS_SURFACE.ANNOTATION_MODE,
      )
    }
    return true
  })
  const annotateSpan = useEffectEvent(({ block, start, end }: BlockSpan) => {
    const liveRange = offsetsToRange(block, start, end)
    if (!liveRange) return
    const range = createRangeSnapshot(liveRange)
    const snapshot = {
      text:
        readPageText(range) ||
        // A page that lets nothing be selected.
        normalizeSelectedText(getBlockText(block).slice(start, end).replace(/\s+/g, " ")),
      ranges: [range],
    }
    annotation.annotate(
      createSelectionSession(snapshot, buildContextSnapshot(snapshot)),
      ANALYTICS_SURFACE.ANNOTATION_MODE,
    )
  })
  useEffect(() => {
    if (!isPhone || !annotation.mode) return undefined
    // The word the toolbar was opened for, which the pen has nothing to do with.
    clearPageSelection()
    const stopPen = startFingerPen({
      isAnnotated: ({ block, start, end }) =>
        (peekAnnotationController()?.registry.overlapping(block, start, end).length ?? 0) > 0,
      onMark: (span) => annotateSpan(span),
    })
    const markEnded = markPagePanelOpen("annotationMode")
    return () => {
      stopPen()
      markEnded()
    }
  }, [annotation.mode, isPhone])
  const dropdownOpenRef = useRef(false)
  // Bumped per external (ebook bridge) selection and per finger's selection, so the
  // position is re-applied even when the toolbar is already visible (visibility
  // doesn't flip then).
  const [selectionTick, setSelectionTick] = useState(0)

  const placeHostForSelection = useCallback(({ ranges, textControl }: SelectionSnapshot) => {
    const root = tooltipContainerRef.current?.getRootNode()
    if (!(root instanceof ShadowRoot) || !(root.host instanceof HTMLElement)) {
      return
    }

    modalDialogHostControllerRef.current ??= createModalDialogHostController(root.host)
    modalDialogHostControllerRef.current.placeForRanges(ranges, textControl?.element ?? null)
  }, [])

  useEffect(
    () => () => {
      modalDialogHostControllerRef.current?.dispose()
      modalDialogHostControllerRef.current = null
    },
    [],
  )

  const updatePosition = useCallback(
    ({ remeasureSelection = false }: { remeasureSelection?: boolean } = {}) => {
      const tooltip = tooltipRef.current
      const viewportHost = tooltipContainerRef.current
      const selectionPosition = selectionPositionRef.current

      if (!isSelectionToolbarVisible || !tooltip || !viewportHost || !selectionPosition) {
        return
      }

      const viewport = getViewportRect()
      const tracker = selectionAnchorTrackerRef.current

      if (remeasureSelection && readTextBoxBoundsRef.current) {
        selectionBoundsRef.current = readTextBoxBoundsRef.current()
      } else if (remeasureSelection && tracker) {
        const measurement = measureSelectionAnchor(tracker, viewport)

        if (measurement.status === "invalid") {
          selectionAnchorTrackerRef.current = null
          selectionBoundsRef.current = null
          selectionScrollTargetsRef.current = []
          selectionPositionRef.current = null
          clearSelectionState()
          setIsSelectionToolbarOpen(false)
          return
        }

        selectionAnchorTrackerRef.current = measurement.tracker
        selectionPositionRef.current = measurement.anchor
        if (measurement.bounds) {
          selectionBoundsRef.current = measurement.bounds
        }
      }

      const nextSelectionPosition = selectionPositionRef.current
      if (!nextSelectionPosition) {
        return
      }

      // Not `100vw`, which stays the same as the reader zooms in.
      tooltip.style.setProperty("--rf-shown-width", `${viewport.width}px`)

      const tooltipRect = tooltip.getBoundingClientRect()
      const toolbarSize = {
        width: tooltipRect.width || tooltip.offsetWidth,
        height: tooltipRect.height || tooltip.offsetHeight,
      }
      const viewportPosition = isPhone
        ? getPhoneToolbarPosition(
            toolbarSize,
            aboveOpenWindow(viewport),
            MARGIN,
            selectionBoundsRef.current,
            { beside: window.top !== window },
          )
        : getToolbarViewportPosition(
            selectionDirectionRef.current,
            nextSelectionPosition,
            toolbarSize,
            viewport,
            MARGIN,
            placement,
            selectionBoundsRef.current,
          )
      const hostPosition = viewportPointToHostPoint(viewportPosition, viewportHost)

      tooltip.style.top = `${hostPosition.y}px`
      tooltip.style.left = `${hostPosition.x}px`
    },
    [clearSelectionState, isPhone, isSelectionToolbarVisible, placement, setIsSelectionToolbarOpen],
  )

  useLayoutEffect(() => {
    updatePosition({ remeasureSelection: true })
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the dependencies are re-run triggers, not values the effect body reads
  }, [updatePosition, selectionTick])

  useEffect(() => {
    if (!isSelectionToolbarVisible) {
      return undefined
    }

    let animationFrameId: number | null = null
    const schedulePositionUpdate = () => {
      if (animationFrameId !== null) {
        return
      }

      animationFrameId = requestAnimationFrame(() => {
        animationFrameId = null
        updatePosition({ remeasureSelection: true })
      })
    }

    const captureScrollOptions: AddEventListenerOptions = { capture: true, passive: true }
    const passiveOptions: AddEventListenerOptions = { passive: true }
    const selectionScrollTargets = selectionScrollTargetsRef.current
    const visualViewport = window.visualViewport
    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedulePositionUpdate)

    document.addEventListener("scroll", schedulePositionUpdate, captureScrollOptions)
    window.addEventListener("scroll", schedulePositionUpdate, passiveOptions)
    window.addEventListener("resize", schedulePositionUpdate)
    visualViewport?.addEventListener("scroll", schedulePositionUpdate, passiveOptions)
    visualViewport?.addEventListener("resize", schedulePositionUpdate)
    selectionScrollTargets.forEach((target) =>
      target.addEventListener("scroll", schedulePositionUpdate, captureScrollOptions),
    )
    if (tooltipRef.current) {
      resizeObserver?.observe(tooltipRef.current)
    }

    return () => {
      document.removeEventListener("scroll", schedulePositionUpdate, true)
      window.removeEventListener("scroll", schedulePositionUpdate)
      window.removeEventListener("resize", schedulePositionUpdate)
      visualViewport?.removeEventListener("scroll", schedulePositionUpdate)
      visualViewport?.removeEventListener("resize", schedulePositionUpdate)
      selectionScrollTargets.forEach((target) =>
        target.removeEventListener("scroll", schedulePositionUpdate, true),
      )
      resizeObserver?.disconnect()
      if (animationFrameId !== null) {
        cancelAnimationFrame(animationFrameId)
      }
    }
  }, [isSelectionToolbarVisible, updatePosition])

  // Two panels at once would lie on top of each other on a phone.
  const isFloatingButtonPanelOpen = usePagePanelOpen("floatingButtonPanel")
  const isPictureListOpen = usePagePanelOpen("pictureList")
  useEffect(() => {
    if (!isPhone || !(isFloatingButtonPanelOpen || isPictureListOpen)) return
    setIsSelectionToolbarOpen(false)
    clearPageSelection()
  }, [isFloatingButtonPanelOpen, isPhone, isPictureListOpen, setIsSelectionToolbarOpen])
  useEffect(
    () => (isSelectionToolbarVisible ? markPagePanelOpen("selectionToolbar") : undefined),
    [isSelectionToolbarVisible],
  )

  useEffect(() => {
    const openToolbar = (
      selectionSnapshot: SelectionSnapshot,
      selectionPosition: { x: number; y: number },
      isByFinger = false,
    ) => {
      if (annotateInMode(selectionSnapshot, isByFinger)) return
      preserveSelectionStateRef.current = false
      // Enter a native modal's top layer (a modal dialog, or the element in
      // fullscreen) before React measures or shows the toolbar.
      placeHostForSelection(selectionSnapshot)
      setSelectionState({
        selection: selectionSnapshot,
        context: buildContextSnapshot(selectionSnapshot),
      })
      // In the side panel a text box holds the user's own words, and
      // Translate's has a toolbar of its own: the toolbar stays shut, and
      // the selection is kept for the right-click menu and the keys.
      if (!onPage && selectionSnapshot.textControl) {
        setIsSelectionToolbarOpen(false)
        return
      }
      // Determine and store selection direction
      selectionDirectionRef.current = selectionStartRef.current
        ? getSelectionDirection(
            selectionStartRef.current.x,
            selectionStartRef.current.y,
            selectionPosition.x,
            selectionPosition.y,
          )
        : SelectionDirection.BOTTOM_RIGHT

      selectionPositionRef.current = selectionPosition
      selectionAnchorTrackerRef.current = createSelectionAnchorTracker(
        selectionSnapshot.ranges,
        selectionPosition,
      )
      selectionBoundsRef.current = null
      const textBox = isByFinger ? selectionSnapshot.textControl?.element : undefined
      readTextBoxBoundsRef.current =
        textBox && tooltipContainerRef.current
          ? trackTextBoxSelection(textBox, tooltipContainerRef.current)
          : null
      selectionScrollTargetsRef.current = collectSelectionScrollTargets(
        textBox
          ? [{ startContainer: textBox, startOffset: 0, endContainer: textBox, endOffset: 0 }]
          : selectionSnapshot.ranges,
      )
      setIsSelectionToolbarOpen(true)
    }

    // On a phone only a mouse's own mouseup counts. A finger's selection ends with none, and the
    // ones its browser adds after a tap end none: a tap on the toolbar's own button would open it
    // again.
    let isMouse = !isPhone
    const handlePointerDown = ({ pointerType }: PointerEvent) => {
      isMouse = pointerType === "mouse"
    }

    // Edge drops the page's selection as a finger comes down where Android's home gesture starts,
    // which the lower part of the toolbar's buttons is in: the tap still has to reach its button.
    // By touch events: Edge sends no pointer events for a finger once a page that is zoomed in has
    // been scrolled.
    let isFingerOnOverlay = false
    const handleTouchStart = (event: TouchEvent) => {
      isFingerOnOverlay = isEventInsideSelectionOverlay(
        event,
        tooltipContainerRef.current,
        getSelectionOverlayShadowRoot(tooltipContainerRef.current),
      )
    }
    const handleTouchEnd = ({ type }: TouchEvent) => {
      const wasOnOverlay = isFingerOnOverlay
      isFingerOnOverlay = false
      // The phone took it for the swipe home: no tap comes.
      if (wasOnOverlay && type === "touchcancel") handleSelectionChange()
    }

    const handleMouseUp = (e: MouseEvent) => {
      if (!isMouse) return
      if (isPointerDownInsideOverlayRef.current) {
        isPointerDownInsideOverlayRef.current = false
        preserveSelectionStateRef.current = true
        return
      }

      const interactiveTarget = getInteractiveGuardTarget(e)

      // Use requestAnimationFrame to delay selection check
      // This ensures selectionchange event fires first if text selection was cleared
      requestAnimationFrame(() => {
        const isInputOrTextarea =
          document.activeElement instanceof HTMLInputElement ||
          document.activeElement instanceof HTMLTextAreaElement

        if (isInputOrTextarea && e.target !== document.activeElement) {
          return
        }

        // check if there is text selected
        const selection = window.getSelection()
        const overlayShadowRoot = getSelectionOverlayShadowRoot(tooltipContainerRef.current)

        if (
          isSelectionInsideSelectionOverlay(
            selection,
            tooltipContainerRef.current,
            overlayShadowRoot,
          )
        ) {
          preserveSelectionStateRef.current = true
          return
        }

        const selectionSnapshot = readSelectionSnapshot(selection)

        // https://github.com/mengxi-ream/read-frog/issues/547
        // https://github.com/mengxi-ream/read-frog/pull/790
        if (
          !isInputOrTextarea &&
          interactiveTarget &&
          !selection?.containsNode(interactiveTarget, true)
        ) {
          return
        }

        if (selectionSnapshot) {
          openToolbar(selectionSnapshot, { x: e.clientX, y: e.clientY })
        }
      })
    }

    // After a finger's selection: with a handle dragged, the toolbar is open already, and takes
    // the new selection.
    const openForFinger = ({ isInTextBox, x, y }: SettledSelection) => {
      const selectionSnapshot = readSelectionSnapshot(window.getSelection())
      if (!selectionSnapshot) return
      // By the ranges: Edge's own selection is in <body> for text in a shadow root. By both ends: a
      // handle of our window's text can be dragged out onto the page.
      const isInOurUi = isInTextBox
        ? isInReadFrogUi(getDeepActiveElement())
        : selectionSnapshot.ranges.some(
            ({ startContainer, endContainer }) =>
              isInReadFrogUi(startContainer) || isInReadFrogUi(endContainer),
          )
      if (isInOurUi) {
        preserveSelectionStateRef.current = true
        return
      }
      // The window of the last word would lie under the toolbar.
      dismissSelectionPopover()
      openToolbar(selectionSnapshot, { x, y }, true)
      setSelectionTick((tick) => tick + 1)
    }

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button === 2) {
        return
      }

      const overlayShadowRoot = getSelectionOverlayShadowRoot(tooltipContainerRef.current)
      isPointerDownInsideOverlayRef.current = isEventInsideSelectionOverlay(
        e,
        tooltipContainerRef.current,
        overlayShadowRoot,
      )

      if (isPointerDownInsideOverlayRef.current) {
        preserveSelectionStateRef.current = true
        return
      }

      preserveSelectionStateRef.current = false

      // Record selection start position
      selectionStartRef.current = { x: e.clientX, y: e.clientY }
      selectionPositionRef.current = null
      selectionAnchorTrackerRef.current = null
      selectionBoundsRef.current = null
      selectionScrollTargetsRef.current = []

      clearSelectionState()
      setIsSelectionToolbarOpen(false)
    }

    // A press in an overlay doesn't always bubble up to handleMouseDown: the
    // subtitle word card stops its presses inside a fullscreen player, so that
    // the player doesn't take them. On its way down every press passes here.
    const handleMouseDownCapture = (e: MouseEvent) => {
      if (e.button === 2) {
        return
      }

      const overlayShadowRoot = getSelectionOverlayShadowRoot(tooltipContainerRef.current)
      if (isEventInsideSelectionOverlay(e, tooltipContainerRef.current, overlayShadowRoot)) {
        isPointerDownInsideOverlayRef.current = true
        preserveSelectionStateRef.current = true
      }
    }

    const handleSelectionChange = () => {
      const selection = window.getSelection()
      const overlayShadowRoot = getSelectionOverlayShadowRoot(tooltipContainerRef.current)

      if (
        isSelectionInsideSelectionOverlay(selection, tooltipContainerRef.current, overlayShadowRoot)
      ) {
        preserveSelectionStateRef.current = true
        return
      }

      // Once no text is selected, hide the toolbar. A selection across shadow
      // roots can stringify blank (and report isCollapsed) while text is
      // selected, so a blank string is checked by reading the selection. Only
      // then: reading each one would walk a long selection on every change.
      // `type` can't decide it either: Firefox reports "Caret" for text
      // selected in a text control or a shadow root.
      // https://github.com/mengxi-ream/read-frog/issues/2385
      if (
        !selection ||
        (normalizeSelectedText(selection.toString()) === "" && !readSelectionSnapshot(selection))
      ) {
        if (preserveSelectionStateRef.current || isFingerOnOverlay) {
          return
        }

        clearSelectionState()
        selectionPositionRef.current = null
        selectionAnchorTrackerRef.current = null
        selectionBoundsRef.current = null
        selectionScrollTargetsRef.current = []
        // Don't hide toolbar when dropdown is open to prevent unwanted dismissal
        // (Firefox clears selection when dropdown gains focus)
        if (!dropdownOpenRef.current) setIsSelectionToolbarOpen(false)
      }
    }

    const handleDeferredSelection = (event: Event) => {
      const detail = (event as CustomEvent<DeferredSelectionOpenDetail>).detail
      if (
        !detail ||
        typeof detail.text !== "string" ||
        !Number.isFinite(detail.x) ||
        !Number.isFinite(detail.y)
      )
        return
      if (window.getSelection()?.toString() !== detail.text) return
      if (isPhone) {
        fingerWatcher?.adopt()
        openForFinger({ isInTextBox: false, x: detail.x, y: detail.y })
        return
      }
      handleMouseUp(new MouseEvent("mouseup", { clientX: detail.x, clientY: detail.y }))
    }

    const fingerWatcher = isPhone ? watchFingerSelection(openForFinger) : undefined
    if (isPhone) {
      document.addEventListener("pointerdown", handlePointerDown, { capture: true })
      document.addEventListener("touchstart", handleTouchStart, { capture: true, passive: true })
      document.addEventListener("touchend", handleTouchEnd, { capture: true, passive: true })
      document.addEventListener("touchcancel", handleTouchEnd, { capture: true, passive: true })
    }
    document.addEventListener("mouseup", handleMouseUp)
    document.addEventListener("mousedown", handleMouseDown)
    document.addEventListener("mousedown", handleMouseDownCapture, { capture: true })
    document.addEventListener("selectionchange", handleSelectionChange)
    window.addEventListener(DEFERRED_SELECTION_OPEN_EVENT, handleDeferredSelection)
    window.__READ_FROG_SELECTION_TOOLBAR_READY__ = true
    window.dispatchEvent(new CustomEvent(SELECTION_TOOLBAR_READY_EVENT))

    return () => {
      window.__READ_FROG_SELECTION_TOOLBAR_READY__ = false
      window.removeEventListener(DEFERRED_SELECTION_OPEN_EVENT, handleDeferredSelection)
      fingerWatcher?.stop()
      document.removeEventListener("pointerdown", handlePointerDown, { capture: true })
      document.removeEventListener("touchstart", handleTouchStart, { capture: true })
      document.removeEventListener("touchend", handleTouchEnd, { capture: true })
      document.removeEventListener("touchcancel", handleTouchEnd, { capture: true })
      document.removeEventListener("mouseup", handleMouseUp)
      document.removeEventListener("mousedown", handleMouseDown)
      document.removeEventListener("mousedown", handleMouseDownCapture, { capture: true })
      document.removeEventListener("selectionchange", handleSelectionChange)
    }
  }, [
    clearSelectionState,
    isPhone,
    onPage,
    placeHostForSelection,
    setIsSelectionToolbarOpen,
    setSelectionState,
  ])

  useEffect(() => {
    const handler = (e: Event) => {
      dropdownOpenRef.current = Boolean((e as CustomEvent).detail?.open)
    }
    window.addEventListener(DropEvent, handler)
    return () => window.removeEventListener(DropEvent, handler)
  }, [])

  // External selections (e.g. the readfrog.app ebook reader) relay in-book
  // selections that never touch this frame's Selection API, so they enter
  // through CustomEvents and reuse the same state mutations as handleMouseUp
  useEffect(() => {
    const handleExternalSelectionOpen = (e: Event) => {
      const detail = (e as CustomEvent<EbookBridgeSelectionPayload>).detail
      if (!detail) {
        return
      }

      const paragraphs =
        detail.contextParagraphs.length > 0 ? detail.contextParagraphs : [detail.text]

      preserveSelectionStateRef.current = false
      setSelectionState({
        selection: { text: detail.text, ranges: [], anchor: detail.anchor, fromOtherFrame: true },
        context: {
          text: paragraphs.join("\n\n"),
          paragraphs,
        },
        // The book, not the reader page this toolbar runs on.
        noteOrigin: getEbookNoteOrigin(detail),
      })
      selectionDirectionRef.current = EXTERNAL_SELECTION_DIRECTION_MAP[detail.direction]
      selectionPositionRef.current = detail.anchor
      selectionAnchorTrackerRef.current = null
      readTextBoxBoundsRef.current = null
      // The reader sends the selection's box in this frame's viewport.
      selectionBoundsRef.current = {
        top: detail.rect.top,
        bottom: detail.rect.top + detail.rect.height,
      }
      selectionScrollTargetsRef.current = []
      setIsSelectionToolbarOpen(true)
      // Force a reposition: the toolbar may already be open, in which case the
      // updatePosition layout effect would not re-run on its own.
      setSelectionTick((tick) => tick + 1)
    }

    const handleExternalSelectionClear = () => {
      // Bridged clears only fire for in-book actions (mousedown, collapsed
      // selection, page turn) — the same intent as a top-frame mousedown
      // outside the overlay, so reset the preserve flag like handleMouseDown
      // does instead of letting a stale flag swallow the dismissal.
      preserveSelectionStateRef.current = false

      clearSelectionState()
      selectionPositionRef.current = null
      selectionAnchorTrackerRef.current = null
      selectionBoundsRef.current = null
      selectionScrollTargetsRef.current = []
      // Don't hide toolbar when dropdown is open to prevent unwanted dismissal
      if (!dropdownOpenRef.current) setIsSelectionToolbarOpen(false)
    }

    window.addEventListener(EXTERNAL_SELECTION_OPEN_EVENT, handleExternalSelectionOpen)
    window.addEventListener(EXTERNAL_SELECTION_CLEAR_EVENT, handleExternalSelectionClear)

    return () => {
      window.removeEventListener(EXTERNAL_SELECTION_OPEN_EVENT, handleExternalSelectionOpen)
      window.removeEventListener(EXTERNAL_SELECTION_CLEAR_EVENT, handleExternalSelectionClear)
    }
  }, [clearSelectionState, setIsSelectionToolbarOpen, setSelectionState])

  return (
    <div
      ref={tooltipContainerRef}
      className={cn(
        NOTRANSLATE_CLASS,
        // Collapse to 0x0 while idle: a persistent full-viewport fixed layer
        // makes Chrome claim horizontal touch pans on pages using
        // `touch-action: manipulation`, firing pointercancel and breaking
        // touch drag gestures (e.g. carousels) outside the toolbar.
        isSelectionToolbarVisible
          ? `pointer-events-none fixed inset-0 ${SELECTION_CONTENT_OVERLAY_LAYERS.selectionOverlay}`
          : "pointer-events-none fixed h-0 w-0",
      )}
      {...{ [SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE]: "" }}
    >
      {selectionToolbar.enabled && !isHidden && hasAnyShownItem && (
        <div
          ref={tooltipRef}
          inert={!isSelectionToolbarVisible}
          className={cn(
            `group absolute ${SELECTION_CONTENT_OVERLAY_LAYERS.selectionOverlay} overflow-visible transition-[opacity,transform] duration-150`,
            isSelectionToolbarVisible
              ? "pointer-events-auto opacity-100"
              : "pointer-events-none opacity-0",
          )}
          onPointerEnter={reveal.cancelClose}
          onPointerLeave={reveal.scheduleClose}
          onBlur={reveal.scheduleClose}
          style={{ transform: reveal.shift ? `translateX(${reveal.shift}px)` : undefined }}
        >
          {/* The bar is one box: this element carries its border, background
              and shadow, and when the annotation slot opens it is this box's
              left edge that moves out, so there is no seam to hide. The
              toolbar is measured and placed by the buttons alone. */}
          <div
            data-slot="selection-toolbar-surface"
            className="relative touch-scale-140"
            style={{ opacity: "var(--rf-selection-opacity, 1)" }}
          >
            <div
              data-slot="selection-toolbar-chrome"
              aria-hidden
              className="absolute inset-y-0 right-0 rounded-lg border border-border/50 bg-popover shadow-md transition-[left] duration-150 ease-out"
              style={{ left: reveal.open ? -ANNOTATE_REVEAL_WIDTH_PX : 0 }}
            />
            {annotation.enabled && <AnnotateReveal open={reveal.open} />}
            {/* Clips the buttons' hover fills to the bar's rounded ends; with
                the slot open, its left end is no longer the bar's. The close
                button is positioned against the wrapper above, so it isn't
                clipped. */}
            <div
              data-slot="selection-toolbar-buttons"
              className={cn(
                "relative flex items-center overflow-hidden rounded-lg transition-[border-radius] duration-150 ease-out",
                reveal.open && "rounded-l-none",
              )}
            >
              {annotation.enabled && (
                <>
                  <AnnotateButton onPointerEnter={isPhone ? undefined : reveal.openReveal} />
                  {/* Only with something after it: annotation can be all the bar has. */}
                  {(hasAnyPinnedItem || hasMoreMenu) && (
                    <div className="w-px shrink-0 self-stretch bg-border" />
                  )}
                </>
              )}
              <div className="no-scrollbar flex max-w-105 items-center overflow-x-auto overflow-y-hidden touch:max-w-[calc((var(--rf-shown-width,100vw)-16px)/var(--touch-scale)-64px)] scroll-driven:scroll-fade-x">
                <SelectionToolbarPinnedItems />
              </div>
              {hasAnyPinnedItem && hasMoreMenu && (
                <div className="w-px shrink-0 self-stretch bg-border" />
              )}
              {hasMoreMenu && <SelectionToolbarMoreMenu />}
            </div>
          </div>
          {/* Outside the surface, which is positioned now, yet as faded as the
              bar: the wrapper is not positioned, so the button still sits
              against the toolbar. */}
          {!isPhone && (
            <div style={{ opacity: "var(--rf-selection-opacity, 1)" }}>
              <CloseButton />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
