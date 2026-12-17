import type { FloatingButtonSide } from "@/types/config/floating-button"
import { IconCheck, IconLock, IconLockOpen, IconSettings, IconX } from "@tabler/icons-react"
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
import { isBetaFeatureOn } from "@/utils/beta-features"
import { APP_NAME } from "@/utils/constants/app"
import { isFeatureOn } from "@/utils/features"
import { getFrogClickAction } from "@/utils/floating-button-tools"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { buildSimpleModeRowRoute } from "@/utils/navigation"
import {
  canSidePanelOpenHere,
  isSidePanelEnabled,
  noteBrowserHasNoSidePanel,
  noteSidePanelCannotOpenHere,
} from "@/utils/side-panel"
import { formatBrowserShortcut, useSidePanelShortcuts } from "@/utils/side-panel-shortcuts"
import { cn } from "@/utils/styles/utils"
import { urlMatchesPattern } from "@/utils/url-pattern"
import {
  enablePageTranslationAtom,
  isDraggingButtonAtom,
  isFloatingButtonHiddenUntilReloadAtom,
} from "../../atoms"
import { shadowWrapper } from "../../main"
import HiddenButton from "./components/hidden-button"
import { ToolkitButton } from "./toolkit"
import { useFloatingButtonTools } from "./use-floating-button-tools"

const readFrogLogoUrl = new URL(readFrogLogo, browser.runtime.getURL("/")).href
const LONG_PRESS_DELAY_MS = 350
const DRAG_START_DISTANCE_PX = 6
const MIN_FLOATING_CONTAINER_TOP_PX = 30
const FLOATING_CONTAINER_BOTTOM_CLEARANCE_PX = 200
const FIREFOX_SIDEBAR_USER_ACTION_TOAST_ID = "firefox-sidebar-user-action"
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
  "pointer-events-none invisible absolute flex size-6 cursor-pointer items-center justify-center",
  "text-neutral-300 transition-[color,left,right,transform] duration-300 hover:scale-110 hover:text-neutral-500 active:scale-90 active:text-neutral-500",
  "dark:text-neutral-700 dark:hover:text-neutral-500 dark:active:text-neutral-500",
)
const floatingButtonControlOffsetClassNames = {
  right: {
    collapsed: "left-0",
    expanded: "-left-6",
  },
  left: {
    collapsed: "right-0",
    expanded: "-right-6",
  },
} satisfies Record<FloatingButtonSide, { collapsed: string; expanded: string }>

function getSidePanelCommands() {
  return sendMessage("getSidePanelCommands", undefined)
}

/** `keys` is the side panel's keyboard shortcut, which opens it in Firefox too; empty when unset. */
function FirefoxSidebarHelpToast({ keys }: { keys: string }) {
  return (
    <span>
      {keys
        ? i18n.t("sidePanel.firefoxUserActionShortcutHint", [keys])
        : i18n.t("sidePanel.firefoxUserActionHint")}{" "}
      <a
        href={i18n.t("sidePanel.firefoxUserActionHelpUrl")}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary underline underline-offset-2"
      >
        {i18n.t("sidePanel.firefoxUserActionHelpText")}
      </a>
    </span>
  )
}

function getFloatingButtonSide(side: string | undefined): FloatingButtonSide {
  return side === "left" ? "left" : "right"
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
  const translationState = useAtomValue(enablePageTranslationAtom)
  const [isDraggingButton, setIsDraggingButton] = useAtom(isDraggingButtonAtom)
  const [isDropdownOpen, setIsDropdownOpen] = useState(false)
  const [isToolkitOpen, setIsToolkitOpen] = useState(false)
  const [isHitAreaExpanded, setIsHitAreaExpanded] = useState(false)
  const [dragPreviewPosition, setDragPreviewPosition] = useState<DragPoint | null>(null)
  const isFullscreen = useIsFullscreen()
  const isHiddenUntilReload = useAtomValue(isFloatingButtonHiddenUntilReloadAtom)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mainButtonRef = useRef<HTMLDivElement | null>(null)
  const stackRef = useRef<HTMLDivElement | null>(null)
  const pendingDragRef = useRef<PendingDragState | null>(null)
  const lastDragPreviewRef = useRef<DragPoint | null>(null)
  const isFloatingButtonLocked = floatingButton.locked
  const sidePanelShortcut = useSidePanelShortcuts(
    getSidePanelCommands,
    isSidePanelEnabled(config),
  )?.panel
  const floatingButtonSide = getFloatingButtonSide(floatingButton.side)
  const isFloatingButtonExpanded = isHitAreaExpanded || isDropdownOpen || isToolkitOpen
  const isMainButtonAttached = isFloatingButtonLocked || isFloatingButtonExpanded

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

  // Going fullscreen removes the button from the DOM, so an in-flight drag can
  // never receive its pointerup: cancel it here, or the body keeps the grabbing
  // cursor and the text-selection lock after fullscreen exits.
  useEffect(() => {
    if (!isFullscreen) return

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
  }, [isFullscreen, setIsDraggingButton])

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

  // The click stays on the panel where it can't open, and says so, instead of doing something else.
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

  /**
   * Where the panel would not open, says so, and the page's other ways into it step aside: in a
   * popup window the background has recorded, before the page has its own answer
   * (`getTabSidePanelSupport`), or where the browser turns `open()` down (360's browsers). A
   * browser with no API for it after all (Opera before 135) is then one without a panel, where
   * the frog translates, as Options offers no other click there.
   */
  const toggleSidePanel = () => {
    void Promise.resolve(sendMessage("toggleSidePanel", undefined)).then((result) => {
      if (!result || result.ok) return
      if (result.reason === "unsupported" || result.reason === "toggle-failed") {
        if (result.reason === "unsupported") noteBrowserHasNoSidePanel()
        noteSidePanelCannotOpenHere()
        showSidePanelCannotOpenToast()
        return
      }
      if (result.reason === "requires-extension-user-action") {
        if (!mainButtonRef.current) return

        anchoredToastManager.add({
          id: FIREFOX_SIDEBAR_USER_ACTION_TOAST_ID,
          positionerProps: {
            anchor: mainButtonRef.current,
            side: floatingButtonSide === "right" ? "left" : "right",
            sideOffset: 8,
          },
          type: "info",
          title: <FirefoxSidebarHelpToast keys={formatBrowserShortcut(sidePanelShortcut)} />,
        })
      }
    })
  }

  const tools = useFloatingButtonTools({
    toggleSidePanel,
    sidePanelShortcut,
  })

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

  const handleFloatingButtonClick = () => {
    if (getFrogClickAction(config) === "panel") {
      if (canSidePanelOpenHere()) toggleSidePanel()
      else showSidePanelCannotOpenToast()
      return
    }
    togglePageTranslation()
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
    setIsDraggingButton(true)
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return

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
      if (pointerDistance > DRAG_START_DISTANCE_PX) {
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
      void setFloatingButton({ position: nextPosition, side: nextSide })
      setIsDraggingButton(false)
      return
    }

    lastDragPreviewRef.current = null
    setDragPreviewPosition(null)
    setIsDraggingButton(false)

    if (shouldTriggerClick) {
      handleFloatingButtonClick()
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    finishPointerInteraction(e, true)
  }

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    finishPointerInteraction(e, false)
  }

  const handleMouseEnter = () => {
    if (!isDraggingButton) {
      setIsHitAreaExpanded(true)
    }
  }

  const handleMouseLeave = () => {
    if (!isDropdownOpen && !isToolkitOpen && !isDraggingButton) {
      setIsHitAreaExpanded(false)
    }
  }

  if (
    isFullscreen ||
    isHiddenUntilReload ||
    !isFeatureOn(config, "floatingButton") ||
    !floatingButton.visible ||
    floatingButton.disabledFloatingButtonPatterns.some((pattern) =>
      urlMatchesPattern(window.location.href, pattern),
    )
  ) {
    return null
  }

  const containerStyle: React.CSSProperties =
    isDraggingButton && dragPreviewPosition
      ? {
          left: `${dragPreviewPosition.x}px`,
          right: "auto",
          top: `${dragPreviewPosition.y}px`,
        }
      : {
          left: floatingButtonSide === "left" ? "0px" : undefined,
          right:
            floatingButtonSide === "right" ? "var(--removed-body-scroll-bar-size, 0px)" : undefined,
          top: `${floatingButton.position * 100}vh`,
          // Taller than the room below its top (a short window, or tools added
          // since it was put there), the column moves up until its bottom is on
          // screen. A percentage in translateY is of the column's own height.
          transform: `translateY(min(0px, calc(${100 - floatingButton.position * 100}vh - 100%)))`,
        }

  // Locked, the tools stay out with the frog. The gear still waits for the
  // pointer to come over them: until it fades in, its place is the page's.
  const areToolsOut = isFloatingButtonLocked || isFloatingButtonExpanded
  const restingClassName = isFloatingButtonExpanded ? undefined : "opacity-60"
  const settingsClassName = isFloatingButtonLocked
    ? isFloatingButtonExpanded
      ? "opacity-100"
      : "opacity-0"
    : undefined

  // A menu or panel closed from inside itself, which is outside the column, or
  // gone with its button: no mouseleave will come to fold the column back.
  const foldUnlessHovered = () => {
    if (!containerRef.current?.matches(":hover")) {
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

  return (
    <div
      ref={containerRef}
      data-testid="floating-button-container"
      className={cn(
        "fixed z-2147483647 flex flex-col gap-2 print:hidden",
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
          isFloatingButtonLocked && !isDraggingButton && "pointer-events-auto",
        )}
        onMouseEnter={handleMouseEnter}
      >
        {!isDraggingButton &&
          tools
            .filter((tool) => tool.pinned)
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
              >
                {tool.on && (
                  <IconCheck className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full bg-success text-white" />
                )}
              </HiddenButton>
            ))}
        {!isDraggingButton && isBetaFeatureOn(config, "toolkit") && (
          <ToolkitButton
            side={floatingButtonSide}
            expanded={areToolsOut}
            className={restingClassName}
            open={isToolkitOpen}
            onOpenChange={handleToolkitOpenChange}
            panelAnchor={stackRef}
            tools={tools}
          />
        )}
        <div className="relative">
          <div
            ref={mainButtonRef}
            data-testid="floating-main-button"
            className={cn(
              "pointer-events-auto relative flex h-10 items-center border-border bg-white shadow-lg transition-transform duration-300 dark:bg-neutral-900",
              isDraggingButton
                ? "w-10 cursor-grabbing touch-none justify-center rounded-full border opacity-100"
                : floatingButtonSide === "right"
                  ? "w-11 justify-start rounded-l-full border border-r-0"
                  : "w-11 justify-end rounded-r-full border border-l-0",
              !isDraggingButton &&
                (isMainButtonAttached
                  ? "translate-x-0"
                  : floatingButtonSide === "right"
                    ? "translate-x-6"
                    : "-translate-x-6"),
              !isDraggingButton && (isFloatingButtonExpanded ? "opacity-100" : "opacity-60"),
              !isDraggingButton && "cursor-pointer",
            )}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
          >
            <img
              src={readFrogLogoUrl}
              alt={APP_NAME}
              className={cn(
                "h-8 w-8 rounded-full",
                !isDraggingButton && (floatingButtonSide === "right" ? "ml-1" : "mr-1"),
              )}
            />
          </div>

          {!isDraggingButton && (
            <>
              <FloatingButtonCloseMenu
                expanded={isFloatingButtonExpanded}
                side={floatingButtonSide}
                onDropdownOpenChange={handleDropdownOpenChange}
              />
              <FloatingButtonLockControl
                expanded={isFloatingButtonExpanded}
                side={floatingButtonSide}
              />
            </>
          )}
        </div>
      </div>
      {!isDraggingButton && (
        <HiddenButton
          side={floatingButtonSide}
          expanded={areToolsOut}
          className={settingsClassName}
          icon={<IconSettings className="h-5 w-5" />}
          label={i18n.t("options.floatingButton.tooltips.settings")}
          onClick={() => {
            void sendMessage("openOptionsPage", undefined)
          }}
        />
      )}
    </div>
  )
}

interface FloatingButtonCloseMenuProps {
  expanded: boolean
  side: FloatingButtonSide
  onDropdownOpenChange: (open: boolean) => void
}

function FloatingButtonCloseMenu({
  expanded,
  side,
  onDropdownOpenChange,
}: FloatingButtonCloseMenuProps) {
  const [floatingButton, setFloatingButton] = useAtom(configFieldsAtomMap.floatingButton)
  const setHiddenUntilReload = useSetAtom(isFloatingButtonHiddenUntilReloadAtom)
  const [open, setOpen] = useState(false)
  const controlOffsetClassName =
    !floatingButton.locked && !expanded
      ? floatingButtonControlOffsetClassNames[side].collapsed
      : floatingButtonControlOffsetClassNames[side].expanded

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    onDropdownOpenChange(nextOpen)
  }

  // The menu closes with its button, whatever takes the button away.
  const closeWithButton = useEffectEvent(() => onDropdownOpenChange(false))
  useEffect(() => () => closeWithButton(), [])

  const handleHideOnSite = (hostname: string) => {
    void setFloatingButton({
      ...floatingButton,
      disabledFloatingButtonPatterns: addSitePattern(
        floatingButton.disabledFloatingButtonPatterns ?? [],
        hostname,
      ),
    })
  }

  const handleHideOnAllSites = () => {
    void setFloatingButton({ ...floatingButton, visible: false })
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
              expanded && "pointer-events-auto visible",
              open && "pointer-events-auto visible",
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
  side: FloatingButtonSide
}

function FloatingButtonLockControl({ expanded, side }: FloatingButtonLockControlProps) {
  const [floatingButton, setFloatingButton] = useAtom(configFieldsAtomMap.floatingButton)
  const locked = floatingButton.locked
  const controlOffsetClassName =
    !locked && !expanded
      ? floatingButtonControlOffsetClassNames[side].collapsed
      : floatingButtonControlOffsetClassNames[side].expanded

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
        expanded && "pointer-events-auto visible",
      )}
      onClick={handleToggleLocked}
    >
      {locked ? <IconLock className="h-3 w-3" /> : <IconLockOpen className="h-3 w-3" />}
    </button>
  )
}
