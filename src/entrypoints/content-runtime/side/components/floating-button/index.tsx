import type { FloatingButtonSide } from "@/types/config/floating-button"
import { IconCheck, IconLock, IconLockOpen, IconX } from "@tabler/icons-react"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { browser } from "#imports"
import readFrogLogo from "@/assets/icons/read-frog.png?url&no-inline"
import { addSitePattern, HideMenuItems } from "@/components/hide-menu-items"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { anchoredToastManager } from "@/components/ui/base-ui/toast"
import { useIsFullscreen } from "@/hooks/use-is-fullscreen"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { createFeatureUsageContext } from "@/utils/analytics"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { controlVisibilityAtoms } from "@/utils/atoms/control-visibility"
import { APP_NAME } from "@/utils/constants/app"
import { isUnderFinger } from "@/utils/dom/under-finger"
import { isFeatureOn } from "@/utils/features"
import { getFrogClickAction } from "@/utils/floating-button-tools"
import { i18n } from "@/utils/i18n"
import { IN_PAGE_PANEL_WIDTH_VAR } from "@/utils/in-page-panel"
import { sendMessage } from "@/utils/message"
import { buildSimpleModeRowRoute } from "@/utils/navigation"
import { markPagePanelOpen, usePagePanelOpen } from "@/utils/page-panels"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { cn } from "@/utils/styles/utils"
import { urlMatchesPattern } from "@/utils/url-pattern"
import {
  enablePageTranslationAtom,
  isDraggingButtonAtom,
  isFloatingButtonHiddenUntilReloadAtom,
} from "../../atoms"
import { shadowWrapper } from "../../main"
import { MangaButton } from "../../manga/ui/manga-button"
import { useMangaSwitch } from "../../manga/ui/use-manga"
import { AccentHint } from "../accent-hint"
import HiddenButton from "./components/hidden-button"
import { SettingsButton, SettingsPopover, showSettings } from "./settings-popover"
import { ToolkitButton } from "./toolkit"
import { useFloatingButtonTools } from "./use-floating-button-tools"
import { useGuidePassage } from "./use-guide-passage"
import { useKeyboardUp } from "./use-keyboard-up"

const readFrogLogoUrl = new URL(readFrogLogo, browser.runtime.getURL("/")).href
const LONG_PRESS_DELAY_MS = 350
const DRAG_START_DISTANCE_PX = 6
/** A finger tapping moves more than a mouse clicking. */
const FINGER_DRAG_START_DISTANCE_PX = 10
/** How long the column pulled out by a tap stays, with nothing tapped in it. */
const PULLED_OUT_MS = 4000
const MIN_FLOATING_CONTAINER_TOP_PX = 30
const FLOATING_CONTAINER_BOTTOM_CLEARANCE_PX = 200
const PAGE_TRANSLATION_OFF_TOAST_ID = "page-translation-off"
const SIDE_PANEL_CANNOT_OPEN_TOAST_ID = "side-panel-cannot-open"

interface DragPoint {
  x: number
  y: number
}

interface PendingDragState {
  pointerId: number
  startClientX: number
  startClientY: number
  currentClientX: number
  currentClientY: number
  pointerOffsetX: number
  pointerOffsetY: number
  mainOffsetY: number
  buttonWidth: number
  buttonHeight: number
  hasActiveDrag: boolean
  longPressTimerId: number
}

const floatingButtonControlClassName = cn(
  "pointer-events-none invisible absolute flex size-6 cursor-pointer items-center justify-center opacity-0",
  "text-neutral-300 transition-[color,left,right,transform,opacity,visibility] duration-300 hover:scale-110 hover:text-neutral-500 active:scale-90 active:text-neutral-500",
  "dark:text-neutral-700 dark:hover:text-neutral-500 dark:active:text-neutral-500",
)
const floatingButtonControlShownClassName = "pointer-events-auto visible opacity-100"
/** Beside the edge tab wherever it stands, so they move only when it does. */
const floatingButtonControlOffsetClassNames = {
  right: {
    tabTucked: "left-0",
    tabOut: "-left-6",
  },
  left: {
    tabTucked: "right-0",
    tabOut: "-right-6",
  },
} satisfies Record<FloatingButtonSide, { tabTucked: string; tabOut: string }>

function getFloatingButtonSide(side: string | undefined): FloatingButtonSide {
  return side === "left" ? "left" : "right"
}

/** What sticks out of the screen's edge: the frog, or the tab it shares with the manga button. */
function getEdgeTabClassName({
  side,
  out,
  opaque,
}: {
  side: FloatingButtonSide
  out: boolean
  opaque: boolean
}) {
  return cn(
    "pointer-events-auto relative flex w-11 border border-border bg-white shadow-lg duration-300 dark:bg-neutral-900",
    side === "right" ? "rounded-l-[20px] border-r-0" : "rounded-r-[20px] border-l-0",
    out ? "translate-x-0" : side === "right" ? "translate-x-6" : "-translate-x-6",
    opaque ? "opacity-100" : "opacity-60",
  )
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function getPointerDistance(startX: number, startY: number, currentX: number, currentY: number) {
  return Math.hypot(currentX - startX, currentY - startY)
}

function getDragPreviewPosition(pendingDrag: PendingDragState): DragPoint {
  return {
    x: clamp(
      pendingDrag.currentClientX - pendingDrag.pointerOffsetX,
      0,
      Math.max(0, window.innerWidth - pendingDrag.buttonWidth),
    ),
    y: clamp(
      pendingDrag.currentClientY - pendingDrag.pointerOffsetY,
      0,
      Math.max(0, window.innerHeight - pendingDrag.buttonHeight),
    ),
  }
}

function getNormalizedFloatingContainerTop(mainButtonTop: number, mainOffsetY: number) {
  const viewportHeight = Math.max(1, window.innerHeight)
  const maxTop = Math.max(
    MIN_FLOATING_CONTAINER_TOP_PX,
    viewportHeight - FLOATING_CONTAINER_BOTTOM_CLEARANCE_PX,
  )
  const containerTop = clamp(mainButtonTop - mainOffsetY, MIN_FLOATING_CONTAINER_TOP_PX, maxTop)
  return containerTop / viewportHeight
}

export default function FloatingButton() {
  const config = useAtomValue(configAtom)
  const [floatingButton, setFloatingButton] = useAtom(configFieldsAtomMap.floatingButton)
  const { visible, hiddenSites } = useAtomValue(controlVisibilityAtoms.floatingButton)
  const translationState = useAtomValue(enablePageTranslationAtom)
  const [isDraggingButton, setIsDraggingButton] = useAtom(isDraggingButtonAtom)
  const [isDropdownOpen, setIsDropdownOpen] = useState(false)
  const [isToolkitOpen, setIsToolkitOpen] = useState(false)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [isHitAreaExpanded, setIsHitAreaExpanded] = useState(false)
  /** No pointer rests on it then, as a mouse does, which a tablet can have. */
  const [isPulledOutByTap, setIsPulledOutByTap] = useState(false)
  const [dragPreviewPosition, setDragPreviewPosition] = useState<DragPoint | null>(null)
  const isFullscreen = useIsFullscreen()
  const isHiddenUntilReload = useAtomValue(isFloatingButtonHiddenUntilReloadAtom)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mainButtonRef = useRef<HTMLDivElement | null>(null)
  const stackRef = useRef<HTMLDivElement | null>(null)
  const translateButtonRef = useRef<HTMLButtonElement | null>(null)
  const pendingDragRef = useRef<PendingDragState | null>(null)
  const isTapWithoutPointerRef = useRef(false)
  const lastDragPreviewRef = useRef<DragPoint | null>(null)
  const isFloatingButtonLocked = floatingButton.locked
  const floatingButtonSide = getFloatingButtonSide(floatingButton.side)
  const isFloatingButtonExpanded =
    isHitAreaExpanded || isDropdownOpen || isToolkitOpen || isSettingsOpen
  const isMangaOn = useMangaSwitch("enabled")
  const isMangaHintShown = useMangaSwitch("hint")
  const isMangaAsking = useMangaSwitch("asking")
  /** On a manga page the frog shares its tab with the manga button. Dragged, it is by itself. */
  const hasMangaTab = useMangaSwitch("available") && !isDraggingButton
  /** Off, manga translation is an offer: the tab stays out for it, and opaque. */
  const isMangaOffered = hasMangaTab && !isMangaOn
  const isPhone = isPhoneOrTabletBrowser()
  const isKeyboardUp = useKeyboardUp(isPhone)
  const isSelectionWindowOpen = usePagePanelOpen("selectionWindow")
  const isPanelOpen = isToolkitOpen || isSettingsOpen
  /**
   * On a phone, a window can be as wide as the screen, and the keyboard brings a send button here.
   * Not from under its own panel, whose popup has text boxes that bring the keyboard up.
   */
  const makesWay = isPhone && !isPanelOpen && (isKeyboardUp || isSelectionWindowOpen)
  const isAtGuidePassage = useGuidePassage(isPhone)

  useEffect(() => {
    if (!isDraggingButton) return undefined

    const previousUserSelect = document.body.style.userSelect
    const previousCursor = document.body.style.cursor
    document.body.style.userSelect = "none"
    document.body.style.cursor = "grabbing"

    return () => {
      document.body.style.userSelect = previousUserSelect
      document.body.style.cursor = previousCursor
    }
  }, [isDraggingButton])

  useEffect(() => {
    return () => {
      const pendingDrag = pendingDragRef.current
      if (pendingDrag) {
        window.clearTimeout(pendingDrag.longPressTimerId)
      }
    }
  }, [])

  useEffect(
    () => (isPanelOpen ? markPagePanelOpen("floatingButtonPanel") : undefined),
    [isPanelOpen],
  )

  // Pulled out by a tap, the column goes back by itself or with a tap somewhere else.
  useEffect(() => {
    if (!isPulledOutByTap || !isHitAreaExpanded) return undefined
    const fold = () => setIsHitAreaExpanded(false)
    let timer = window.setTimeout(fold, PULLED_OUT_MS)
    const handlePointerDown = (event: PointerEvent) => {
      window.clearTimeout(timer)
      const isInColumn =
        !!containerRef.current && event.composedPath().includes(containerRef.current)
      if (isInColumn) timer = window.setTimeout(fold, PULLED_OUT_MS)
      else fold()
    }
    window.addEventListener("pointerdown", handlePointerDown, { capture: true, passive: true })
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("pointerdown", handlePointerDown, { capture: true })
    }
  }, [isPulledOutByTap, isHitAreaExpanded])

  // Going fullscreen, and making way on a phone, remove the button from the DOM,
  // so an in-flight drag can never receive its pointerup: cancel it here, or the
  // body keeps the grabbing cursor and the text-selection lock after it is back.
  useEffect(() => {
    if (!isFullscreen && !makesWay) return

    const pendingDrag = pendingDragRef.current
    if (pendingDrag) {
      window.clearTimeout(pendingDrag.longPressTimerId)
      pendingDragRef.current = null
    }
    lastDragPreviewRef.current = null
    // oxlint-disable-next-line react/set-state-in-effect -- clears the drag preview once the drag ends
    setDragPreviewPosition(null)
    setIsDraggingButton(false)
    setIsHitAreaExpanded(false)
    setIsDropdownOpen(false)
    setIsToolkitOpen(false)
    setIsSettingsOpen(false)
  }, [isFullscreen, makesWay, setIsDraggingButton])

  // A click set to translate the page, while simple mode has page translation off, says so
  // beside the button and offers the switch, instead of quietly doing something else.
  const showPageTranslationOffToast = () => {
    if (!mainButtonRef.current) return

    anchoredToastManager.add({
      id: PAGE_TRANSLATION_OFF_TOAST_ID,
      positionerProps: {
        anchor: mainButtonRef.current,
        side: floatingButtonSide === "right" ? "left" : "right",
        sideOffset: 8,
      },
      type: "info",
      title: i18n.t("options.floatingButton.pageTranslationOff"),
      actionProps: {
        children: i18n.t("options.shortcuts.turnOn"),
        onClick: () => {
          anchoredToastManager.close(PAGE_TRANSLATION_OFF_TOAST_ID)
          void sendMessage("openOptionsPage", { route: buildSimpleModeRowRoute("pageTranslation") })
        },
      },
    })
  }

  // The click stays on the panel where it can't open, and says so, instead of doing something else:
  // where the page can't show it, as in a tab from before the extension was updated.
  const showSidePanelCannotOpenToast = () => {
    if (!mainButtonRef.current) return

    anchoredToastManager.add({
      id: SIDE_PANEL_CANNOT_OPEN_TOAST_ID,
      positionerProps: {
        anchor: mainButtonRef.current,
        side: floatingButtonSide === "right" ? "left" : "right",
        sideOffset: 8,
      },
      type: "info",
      title: i18n.t("options.floatingButton.sidePanelCannotOpen"),
    })
  }

  // Sent before anything is awaited: Chrome and Edge open their panel only while the click is
  // being handled.
  const toggleSidePanel = () => {
    void Promise.resolve(sendMessage("toggleSidePanel", undefined)).then(
      (result) => {
        if (result && !result.ok) showSidePanelCannotOpenToast()
      },
      () => showSidePanelCannotOpenToast(),
    )
  }

  const togglePageTranslation = () => {
    if (!isFeatureOn(config, "pageTranslation")) {
      showPageTranslationOffToast()
      return
    }

    const nextEnabled = !translationState.enabled
    void sendMessage("tryToSetEnablePageTranslationOnContentScript", {
      enabled: nextEnabled,
      analyticsContext: nextEnabled
        ? createFeatureUsageContext(
            ANALYTICS_FEATURE.PAGE_TRANSLATION,
            ANALYTICS_SURFACE.FLOATING_BUTTON,
          )
        : undefined,
    })
  }

  const tools = useFloatingButtonTools({ toggleSidePanel, togglePageTranslation })
  const doesFrogTranslate = getFrogClickAction(config) === "translate"
  /** At the text the website's guide gives the reader to try on, until it is translated. */
  const isGuideHintShown =
    isAtGuidePassage &&
    !translationState.enabled &&
    !isPanelOpen &&
    !isDraggingButton &&
    (doesFrogTranslate || tools.some((tool) => tool.id === "translate" && tool.pinned))

  const isEdgeTabOut =
    isFloatingButtonLocked || isFloatingButtonExpanded || isMangaOffered || isGuideHintShown
  // Locked, the tools stay out with the frog. The gear still waits for the
  // pointer to come over them: until it fades in, its place is the page's.
  const areToolsOut = isFloatingButtonLocked || isFloatingButtonExpanded || isGuideHintShown
  // A finger can't hover to bring it to full, and on a phone the page's text runs under it.
  const isOpaque = isFloatingButtonExpanded || isPhone

  const handleFloatingButtonClick = () => {
    if (getFrogClickAction(config) === "panel") {
      toggleSidePanel()
      return
    }
    togglePageTranslation()
  }

  const handleTap = () => {
    // By the tools, not the tab, which is out by itself to offer manga translation.
    if (isPhone && !areToolsOut) {
      setIsPulledOutByTap(true)
      setIsHitAreaExpanded(true)
      return
    }
    handleFloatingButtonClick()
  }

  const startActiveDrag = () => {
    const pendingDrag = pendingDragRef.current
    if (!pendingDrag || pendingDrag.hasActiveDrag) return

    pendingDrag.hasActiveDrag = true
    const nextPreviewPosition = getDragPreviewPosition(pendingDrag)
    lastDragPreviewRef.current = nextPreviewPosition
    setDragPreviewPosition(nextPreviewPosition)
    setIsHitAreaExpanded(false)
    setIsDropdownOpen(false)
    setIsToolkitOpen(false)
    setIsSettingsOpen(false)
    setIsDraggingButton(true)
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    isTapWithoutPointerRef.current = false
    if (e.pointerType === "mouse" && e.button !== 0) return
    // Held beside it, the page's text is to be selected.
    if (isPhone && !isUnderFinger(e.currentTarget, e.clientX, e.clientY)) return

    const mainButton = mainButtonRef.current ?? e.currentTarget
    const mainButtonRect = mainButton.getBoundingClientRect()
    const containerRect = containerRef.current?.getBoundingClientRect()
    const mainOffsetY = containerRect ? mainButtonRect.top - containerRect.top : 0

    e.preventDefault()
    if (typeof e.currentTarget.setPointerCapture === "function") {
      e.currentTarget.setPointerCapture(e.pointerId)
    }

    pendingDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      currentClientX: e.clientX,
      currentClientY: e.clientY,
      pointerOffsetX: e.clientX - mainButtonRect.left,
      pointerOffsetY: e.clientY - mainButtonRect.top,
      mainOffsetY,
      buttonWidth: mainButtonRect.width || 40,
      buttonHeight: mainButtonRect.height || 40,
      hasActiveDrag: false,
      longPressTimerId: window.setTimeout(startActiveDrag, LONG_PRESS_DELAY_MS),
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pendingDrag = pendingDragRef.current
    if (!pendingDrag || pendingDrag.pointerId !== e.pointerId) return

    pendingDrag.currentClientX = e.clientX
    pendingDrag.currentClientY = e.clientY

    if (!pendingDrag.hasActiveDrag) {
      const pointerDistance = getPointerDistance(
        pendingDrag.startClientX,
        pendingDrag.startClientY,
        e.clientX,
        e.clientY,
      )
      const startDistance =
        e.pointerType === "touch" ? FINGER_DRAG_START_DISTANCE_PX : DRAG_START_DISTANCE_PX
      if (pointerDistance > startDistance) {
        startActiveDrag()
      }
    }

    if (pendingDrag.hasActiveDrag) {
      const nextPreviewPosition = getDragPreviewPosition(pendingDrag)
      lastDragPreviewRef.current = nextPreviewPosition
      setDragPreviewPosition(nextPreviewPosition)
    }
  }

  const finishPointerInteraction = (
    e: React.PointerEvent<HTMLDivElement>,
    shouldTriggerClick: boolean,
  ) => {
    const pendingDrag = pendingDragRef.current
    if (!pendingDrag || pendingDrag.pointerId !== e.pointerId) return

    window.clearTimeout(pendingDrag.longPressTimerId)
    pendingDragRef.current = null

    if (typeof e.currentTarget.releasePointerCapture === "function") {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }

    if (pendingDrag.hasActiveDrag) {
      const finalPreviewPosition = lastDragPreviewRef.current ?? getDragPreviewPosition(pendingDrag)
      const finalCenterX = finalPreviewPosition.x + pendingDrag.buttonWidth / 2
      const nextSide: FloatingButtonSide = finalCenterX < window.innerWidth / 2 ? "left" : "right"
      const nextPosition = getNormalizedFloatingContainerTop(
        finalPreviewPosition.y,
        pendingDrag.mainOffsetY,
      )

      lastDragPreviewRef.current = null
      setDragPreviewPosition(null)
      setIsDraggingButton(false)
      // The system took the finger over, for its Back or Home gesture: it didn't let go here.
      if (isPhone && e.type === "pointercancel") return
      void setFloatingButton({ position: nextPosition, side: nextSide })
      return
    }

    lastDragPreviewRef.current = null
    setDragPreviewPosition(null)
    setIsDraggingButton(false)

    if (shouldTriggerClick) handleTap()
  }

  // Comes after the pointerdown there should be for it: see `createFingersDown`. Such a finger can't
  // drag the button either.
  const handleTouchStart = ({
    currentTarget,
    changedTouches,
  }: React.TouchEvent<HTMLDivElement>) => {
    const { clientX, clientY } = changedTouches[0]!
    isTapWithoutPointerRef.current =
      pendingDragRef.current === null && isUnderFinger(currentTarget, clientX, clientY)
  }

  const handleClick = () => {
    if (!isTapWithoutPointerRef.current) return
    isTapWithoutPointerRef.current = false
    handleTap()
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    finishPointerInteraction(e, true)
  }

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    finishPointerInteraction(e, false)
  }

  const handleMouseEnter = () => {
    // A tap sends mouse events too: each one here, as to translate, would bring the column out.
    if (!isDraggingButton && !isPhone) {
      setIsHitAreaExpanded(true)
    }
  }

  const handlePointerEnter = (e: React.PointerEvent) => {
    if (!isPhone || isDraggingButton || e.pointerType !== "mouse") return
    setIsPulledOutByTap(false)
    setIsHitAreaExpanded(true)
  }

  const handleMouseLeave = () => {
    // A tap brings the mouse along, and lets it go back to where it was.
    if (isPulledOutByTap) return
    if (!isDropdownOpen && !isToolkitOpen && !isSettingsOpen && !isDraggingButton) {
      setIsHitAreaExpanded(false)
    }
  }

  if (
    makesWay ||
    isFullscreen ||
    isHiddenUntilReload ||
    !isFeatureOn(config, "floatingButton") ||
    !visible ||
    hiddenSites.some((pattern) => urlMatchesPattern(window.location.href, pattern))
  ) {
    return null
  }

  // On a phone 100vh is the height without the browser's bars, more than there is with them, and a
  // drag measures against what there is: in vh the button would jump as it is let go.
  const viewportUnit = isPhone ? "dvh" : "vh"
  const containerStyle: React.CSSProperties =
    isDraggingButton && dragPreviewPosition
      ? {
          left: `${dragPreviewPosition.x}px`,
          right: "auto",
          top: `${dragPreviewPosition.y}px`,
        }
      : {
          left: floatingButtonSide === "left" ? "0px" : undefined,
          // Clear of the side panel in the page (in-page-panel.ts) while it is open.
          right:
            floatingButtonSide === "right"
              ? `calc(var(--removed-body-scroll-bar-size, 0px) + var(${IN_PAGE_PANEL_WIDTH_VAR}, 0px))`
              : undefined,
          top: `${floatingButton.position * 100}${viewportUnit}`,
          // Taller than the room below its top (a short window, or tools added
          // since it was put there), the column moves up until its bottom is on
          // screen. A percentage in translateY is of the column's own height.
          transform: `translateY(min(0px, calc(${100 - floatingButton.position * 100}${viewportUnit} - 100%)))`,
        }

  const edgeTabClassName = getEdgeTabClassName({
    side: floatingButtonSide,
    out: isEdgeTabOut,
    opaque: isOpaque || isMangaOffered,
  })
  // Where they come out, the manga button's hint has its arrow.
  const areControlsOut = isFloatingButtonExpanded && !isMangaHintShown

  const restingClassName = isOpaque ? undefined : "opacity-60"
  const settingsClassName = isFloatingButtonLocked
    ? isFloatingButtonExpanded
      ? "opacity-100"
      : "opacity-0"
    : undefined

  // A menu or panel closed from inside itself, which is outside the column, or
  // gone with its button: no mouseleave will come to fold the column back.
  const foldUnlessHovered = () => {
    // A tap leaves `:hover` behind.
    if (isPulledOutByTap || !containerRef.current?.matches(":hover")) {
      setIsHitAreaExpanded(false)
    }
  }

  const handleDropdownOpenChange = (open: boolean) => {
    setIsDropdownOpen(open)
    if (!open) foldUnlessHovered()
  }

  const handleToolkitOpenChange = (open: boolean) => {
    setIsToolkitOpen(open)
    if (!open) foldUnlessHovered()
  }

  const handleSettingsOpenChange = (open: boolean) => {
    setIsSettingsOpen(open)
    if (!open) foldUnlessHovered()
  }

  return (
    <div
      ref={containerRef}
      data-testid="floating-button-container"
      className={cn(
        "fixed flex flex-col gap-2 print:hidden",
        // Under the question in the corner, which stays till it is answered: at one height, the
        // one that loaded last would lie on top.
        isMangaAsking ? "z-2147483646" : "z-2147483647",
        isFloatingButtonExpanded ? "pointer-events-auto" : "pointer-events-none",
        isDraggingButton
          ? "items-center"
          : floatingButtonSide === "right"
            ? "items-end"
            : "items-start",
        !isDraggingButton &&
          isFloatingButtonExpanded &&
          (floatingButtonSide === "right" ? "pl-6" : "pr-6"),
      )}
      style={containerStyle}
      onMouseLeave={handleMouseLeave}
    >
      <div
        ref={stackRef}
        data-testid="floating-button-stack"
        className={cn(
          "flex flex-col gap-2",
          isDraggingButton
            ? "items-center"
            : floatingButtonSide === "right"
              ? "items-end"
              : "items-start",
          // The gaps between the buttons count as the column too.
          (isFloatingButtonLocked || isGuideHintShown) &&
            !isDraggingButton &&
            "pointer-events-auto",
        )}
        onMouseEnter={handleMouseEnter}
        onPointerEnter={handlePointerEnter}
      >
        {!isDraggingButton &&
          tools
            .filter((tool) => tool.pinned && tool.comesOut)
            .map((tool) => (
              <HiddenButton
                key={tool.id}
                side={floatingButtonSide}
                expanded={areToolsOut}
                className={restingClassName}
                icon={<tool.Icon className="size-5" />}
                label={tool.label}
                shortcutParts={tool.shortcutParts}
                onClick={tool.run}
                buttonRef={tool.id === "translate" ? translateButtonRef : undefined}
              >
                {tool.on && (
                  <IconCheck className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full bg-success text-white" />
                )}
              </HiddenButton>
            ))}
        {!isDraggingButton && (
          <ToolkitButton
            side={floatingButtonSide}
            expanded={areToolsOut}
            className={restingClassName}
            open={isToolkitOpen}
            onOpenChange={handleToolkitOpenChange}
            panelAnchor={stackRef}
            tools={tools}
            onOpenSettings={() => showSettings(() => setIsSettingsOpen(true))}
          />
        )}
        <div className="relative">
          <div
            className={cn(
              hasMangaTab && [
                edgeTabClassName,
                "flex-col transition-[translate,opacity] has-focus-visible:translate-x-0 has-focus-visible:opacity-100",
              ],
            )}
          >
            {!isDraggingButton && <MangaButton side={floatingButtonSide} />}
            {/* Kept as the tab comes and goes: it has captured the pointer that drags it. */}
            <div
              ref={mainButtonRef}
              data-testid="floating-main-button"
              className={cn(
                "flex items-center transition-transform duration-300",
                isDraggingButton
                  ? "pointer-events-auto size-10 cursor-grabbing touch-none justify-center rounded-full border border-border bg-white shadow-lg dark:bg-neutral-900"
                  : [
                      "cursor-pointer",
                      floatingButtonSide === "right" ? "justify-start" : "justify-end",
                      // Up to the manga button and no further: it would lie over that one.
                      hasMangaTab
                        ? "relative h-[38px] touch:after:absolute touch:after:top-0 touch:after:-bottom-1.5"
                        : [edgeTabClassName, "touch-target h-10"],
                      // Before the press: a browser that has started to scroll keeps the finger.
                      "touch:touch-none touch:select-none",
                      // Tucked in, less than half of it is on the screen.
                      isEdgeTabOut ? "touch:after:inset-x-0" : "touch:after:-inset-x-6",
                    ],
              )}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
              onTouchStart={isPhone ? handleTouchStart : undefined}
              onClick={isPhone ? handleClick : undefined}
              // A long press is for dragging it, not for the browser's menu for pictures.
              onContextMenu={
                isPhone
                  ? (event) => {
                      if (pendingDragRef.current) event.preventDefault()
                    }
                  : undefined
              }
            >
              <img
                src={readFrogLogoUrl}
                alt={APP_NAME}
                className={cn(
                  "h-8 w-8 rounded-full touch:pointer-events-none",
                  !isDraggingButton && (floatingButtonSide === "right" ? "ml-1" : "mr-1"),
                )}
              />
              {/* On a phone the frog is often the only button that translates. */}
              {isPhone && doesFrogTranslate && translationState.enabled && !isDraggingButton && (
                <IconCheck
                  className={cn(
                    "pointer-events-none absolute bottom-0.5 size-3 rounded-full bg-success text-white",
                    // On the half that is on the screen.
                    isEdgeTabOut || floatingButtonSide === "left" ? "right-0.5" : "left-1",
                  )}
                />
              )}
            </div>
          </div>
          {isGuideHintShown && (
            <AccentHint
              side={floatingButtonSide}
              anchor={doesFrogTranslate ? mainButtonRef : translateButtonRef}
              title={i18n.t("side.guideHint.title")}
              description={i18n.t("side.guideHint.description")}
            />
          )}

          {/* A phone has these in the Toolkit. */}
          {!isDraggingButton && !isPhone && (
            <>
              <FloatingButtonCloseMenu
                expanded={areControlsOut}
                tabOut={isEdgeTabOut}
                side={floatingButtonSide}
                onDropdownOpenChange={handleDropdownOpenChange}
              />
              <FloatingButtonLockControl
                expanded={areControlsOut}
                tabOut={isEdgeTabOut}
                side={floatingButtonSide}
              />
            </>
          )}
        </div>
      </div>
      {!isDraggingButton && isPhone && (
        <SettingsPopover
          side={floatingButtonSide}
          open={isSettingsOpen}
          onOpenChange={handleSettingsOpenChange}
          phoneAnchor={stackRef}
        />
      )}
      {!isDraggingButton && !isPhone && (
        <SettingsButton
          side={floatingButtonSide}
          expanded={areToolsOut}
          shown={isFloatingButtonExpanded}
          className={settingsClassName}
          open={isSettingsOpen}
          onOpenChange={handleSettingsOpenChange}
        />
      )}
    </div>
  )
}

interface FloatingButtonCloseMenuProps {
  expanded: boolean
  tabOut: boolean
  side: FloatingButtonSide
  onDropdownOpenChange: (open: boolean) => void
}

function FloatingButtonCloseMenu({
  expanded,
  tabOut,
  side,
  onDropdownOpenChange,
}: FloatingButtonCloseMenuProps) {
  const setVisibility = useSetAtom(controlVisibilityAtoms.floatingButton)
  const setHiddenUntilReload = useSetAtom(isFloatingButtonHiddenUntilReloadAtom)
  const [open, setOpen] = useState(false)
  const controlOffsetClassName =
    floatingButtonControlOffsetClassNames[side][tabOut ? "tabOut" : "tabTucked"]

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    onDropdownOpenChange(nextOpen)
  }

  // The menu closes with its button, whatever takes the button away.
  const closeWithButton = useEffectEvent(() => onDropdownOpenChange(false))
  useEffect(() => () => closeWithButton(), [])

  const handleHideOnSite = (hostname: string) => {
    void setVisibility((current) => ({
      hiddenSites: addSitePattern(current.hiddenSites, hostname),
    }))
  }

  const handleHideOnAllSites = () => {
    void setVisibility({ visible: false })
  }

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={i18n.t("options.floatingButton.tooltips.floatingButtonOptions")}
            className={cn(
              floatingButtonControlClassName,
              "-top-1",
              controlOffsetClassName,
              (expanded || open) && floatingButtonControlShownClassName,
            )}
          />
        }
      >
        <IconX className="h-3 w-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        container={shadowWrapper}
        align="start"
        side={side === "right" ? "left" : "right"}
        className="z-2147483647 w-fit! max-w-72 min-w-48 whitespace-nowrap"
      >
        <HideMenuItems
          title={i18n.t("options.floatingButton.closeMenu.title")}
          settingsLocation={`${i18n.t("popup.options")} → ${i18n.t("options.floatingButton.title")}`}
          onHideUntilReload={() => setHiddenUntilReload(true)}
          onHideOnSite={handleHideOnSite}
          onHideOnAllSites={handleHideOnAllSites}
          onItemMouseDown={(e) => e.stopPropagation()}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface FloatingButtonLockControlProps {
  expanded: boolean
  tabOut: boolean
  side: FloatingButtonSide
}

function FloatingButtonLockControl({ expanded, tabOut, side }: FloatingButtonLockControlProps) {
  const [floatingButton, setFloatingButton] = useAtom(configFieldsAtomMap.floatingButton)
  const locked = floatingButton.locked
  const controlOffsetClassName =
    floatingButtonControlOffsetClassNames[side][tabOut ? "tabOut" : "tabTucked"]

  const handleToggleLocked = () => {
    void setFloatingButton({ ...floatingButton, locked: !locked })
  }
  const label = locked
    ? i18n.t("options.floatingButton.tooltips.unlockPosition")
    : i18n.t("options.floatingButton.tooltips.lockPosition")

  return (
    <button
      type="button"
      aria-label={label}
      className={cn(
        floatingButtonControlClassName,
        "-bottom-1",
        controlOffsetClassName,
        expanded && floatingButtonControlShownClassName,
      )}
      onClick={handleToggleLocked}
    >
      {locked ? <IconLock className="h-3 w-3" /> : <IconLockOpen className="h-3 w-3" />}
    </button>
  )
}
