import type { ReactNode, RefObject } from "react"
import type { FloatingButtonSide } from "@/types/config/floating-button"
import type { InPagePopupMessage } from "@/utils/in-page-popup"
import { IconSettings } from "@tabler/icons-react"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import { i18n } from "@/utils/i18n"
import { IN_PAGE_POPUP_PAGE } from "@/utils/in-page-popup"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { PROTECTED_FRAME_HOST, PROTECTED_HOST_ATTRIBUTE } from "@/utils/select-all"
import { cn } from "@/utils/styles/utils"
import {
  createExtensionFrame,
  EXTENSION_FRAME_CONNECT_TIMEOUT_MS,
  greetExtensionFrame,
  isSandboxedPage,
} from "../../extension-frame"
import { shadowWrapper } from "../../main"
import { FloatingButtonTooltip } from "./components/floating-button-tooltip"
import { getHiddenButtonClassName } from "./components/hidden-button"
import { OVERLAY_Z_INDEX_CLASS_NAME, PHONE_COLLISION_AVOIDANCE } from "./toolkit"

const log = createLogger("content/settings-popover")

function openOptionsPage() {
  void sendMessage("openOptionsPage", undefined).catch(() => {})
}

/** Shows the popover, or the options page where the page's server sandboxes it out. */
export function showSettings(show: () => void) {
  if (isSandboxedPage()) openOptionsPage()
  else show()
}

const FRAME_CSS = `
iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  color-scheme: light dark;
}
`

/** The gear under the frog, which shows the toolbar's popup beside itself. */
export function SettingsButton({
  side,
  expanded,
  shown,
  className,
  open,
  onOpenChange,
}: {
  side: FloatingButtonSide
  /** Out beside the frog, rather than tucked behind it. */
  expanded: boolean
  /** On screen: out, and not faded out as it is while the frog is locked and the pointer away. */
  shown: boolean
  className?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const label = i18n.t("options.floatingButton.tooltips.settings")

  return (
    <SettingsPopover side={side} open={open} onOpenChange={onOpenChange}>
      <FloatingButtonTooltip
        content={label}
        side={side}
        // Focus comes back to the gear when the popover closes, so its label would otherwise
        // stay on screen after the gear tucks away or fades out.
        open={tooltipOpen && !open && shown}
        onOpenChange={setTooltipOpen}
        render={
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label={label}
                className={getHiddenButtonClassName({
                  side,
                  expanded,
                  className: cn(
                    "data-popup-open:bg-neutral-100 dark:data-popup-open:bg-neutral-800",
                    className,
                  ),
                })}
              />
            }
          />
        }
      >
        <IconSettings className="h-5 w-5" />
      </FloatingButtonTooltip>
    </SettingsPopover>
  )
}

/**
 * The toolbar's popup beside the column: the popup's own page, in a frame
 * (utils/in-page-popup.ts). The frame is made as the popover opens and taken off as it closes, so
 * the popup asks the server for what it shows (the account, the usage) only while it is open, as
 * the toolbar's does: never as a page loads or the pointer passes over the column. Where the popup
 * can't show, the options page opens instead, as it did before the page had the popup.
 */
export function SettingsPopover({
  side,
  open,
  onOpenChange,
  phoneAnchor,
  children,
}: {
  side: FloatingButtonSide
  open: boolean
  onOpenChange: (open: boolean) => void
  /** On a phone: what it stands beside, as it has no gear there and opens from the Toolkit. */
  phoneAnchor?: RefObject<HTMLElement | null>
  /** The gear, its trigger. */
  children?: ReactNode
}) {
  // Null until the popup says how tall it is: an empty popover would flash first.
  const [frameHeight, setFrameHeight] = useState<number | null>(null)
  // A new frame for each opening, as one opened again while it fades out would keep the old
  // frame, which has said how tall it is already.
  const [frameKey, setFrameKey] = useState(0)
  const [returnFocus, setReturnFocus] = useState(true)
  const label = i18n.t("options.floatingButton.tooltips.settings")

  // In the render that opens it, not in an effect: the new frame must not start as the old one.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setFrameHeight(null)
      setFrameKey((key) => key + 1)
      setReturnFocus(true)
    }
  }

  // The popover closes with its button, whatever takes the button away: the floating button
  // hidden, a drag, full screen.
  const closeWithButton = useEffectEvent(() => onOpenChange(false))
  useEffect(() => () => closeWithButton(), [])

  return (
    <Popover
      open={open}
      modal={phoneAnchor !== undefined}
      onOpenChange={(nextOpen, details) => {
        if (nextOpen && isSandboxedPage()) {
          details.cancel()
          openOptionsPage()
          return
        }
        onOpenChange(nextOpen)
      }}
    >
      {children}
      <PopoverContent
        container={shadowWrapper ?? document.body}
        anchor={phoneAnchor}
        side={side === "right" ? "left" : "right"}
        // Its bottom by the anchor's, growing up as a drawer in it holds it taller.
        align="end"
        collisionAvoidance={phoneAnchor ? PHONE_COLLISION_AVOIDANCE : { align: "shift" }}
        // Not a function: Base UI would then take the focus back from what the reader clicked too.
        finalFocus={returnFocus}
        sideOffset={8}
        positionerClassName={OVERLAY_Z_INDEX_CLASS_NAME}
        className={cn(
          "w-80 gap-0 overflow-hidden p-0 transition-opacity",
          frameHeight === null && "opacity-0",
        )}
        aria-label={label}
      >
        <PopupFrame
          key={frameKey}
          open={open}
          height={frameHeight}
          onHeight={setFrameHeight}
          onClose={(returnsFocus = true) => {
            setReturnFocus(returnsFocus)
            onOpenChange(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

function PopupFrame({
  open,
  height,
  onHeight,
  onClose,
}: {
  /** False while the popover fades out, which it does with the frame still in it. */
  open: boolean
  height: number | null
  onHeight: (height: number) => void
  onClose: (returnsFocus?: boolean) => void
}) {
  const slotRef = useRef<HTMLDivElement | null>(null)
  const handleMessage = useEffectEvent((message: InPagePopupMessage | undefined) => {
    if (message?.type === "size") onHeight(message.height)
    else if (message?.type === "close") onClose(message.returnFocus)
    else if (message?.type === "reload") window.location.reload()
  })
  const close = useEffectEvent(() => onClose())
  const isOpen = useEffectEvent(() => open)

  useEffect(() => {
    const slot = slotRef.current
    if (!slot) return undefined
    let gone = false
    let token: string | null = null
    let port: MessagePort | null = null
    let connectTimer: ReturnType<typeof setTimeout> | undefined
    // The side UI's host, which holds the frame: select-all moves the host to the end of the page
    // (utils/select-all.ts), and moving a frame reloads it in Safari and Chromium before 133.
    const root = slot.getRootNode()
    const sideHost = root instanceof ShadowRoot ? root.host : null
    const sideHostMark = sideHost?.getAttribute(PROTECTED_HOST_ATTRIBUTE) ?? null
    const { host, frame } = createExtensionFrame({
      tag: "read-frog-popup",
      page: IN_PAGE_POPUP_PAGE,
      hostStyle: ["display: block", "width: 100%", "height: 100%"],
      css: FRAME_CSS,
    })
    frame.addEventListener("load", () => {
      if (gone || !token) return
      port?.close()
      port = greetExtensionFrame(frame, token)
      if (port)
        port.onmessage = (event: MessageEvent<InPagePopupMessage>) => {
          if (event.data?.type === "size") clearTimeout(connectTimer)
          handleMessage(event.data)
        }
    })

    const takeOff = () => {
      if (gone) return
      gone = true
      clearTimeout(connectTimer)
      port?.close()
      host.remove()
      if (sideHostMark !== null) sideHost?.setAttribute(PROTECTED_HOST_ATTRIBUTE, sideHostMark)
      if (token) void sendMessage("inPagePopupClosed", { token }).catch(() => {})
    }

    // As the toolbar's popup closes when its window loses focus, this one closes when its tab
    // goes to the background. The frame goes at once: the popover's closing animation would wait
    // for the tab to come back, where the popup would ask the server again for what it shows.
    const takeOffIfHidden = () => {
      if (document.visibilityState !== "hidden") return
      takeOff()
      close()
    }
    document.addEventListener("visibilitychange", takeOffIfHidden)

    sendMessage("openInPagePopup").then(
      (answer) => {
        // Closed, or closing: the frame would load, and ask the server, for a popover on its way out.
        if (gone || !isOpen()) {
          gone = true
          if (answer) void sendMessage("inPagePopupClosed", { token: answer }).catch(() => {})
          return
        }
        if (!answer) {
          close()
          return
        }
        token = answer
        if (sideHostMark !== null)
          sideHost?.setAttribute(PROTECTED_HOST_ATTRIBUTE, PROTECTED_FRAME_HOST)
        // The frame loads once it is in the page, and says hello to the popup then.
        slot.append(host)
        connectTimer = setTimeout(() => {
          log.warn("The popup did not show in the page")
          takeOff()
          close()
          openOptionsPage()
        }, EXTENSION_FRAME_CONNECT_TIMEOUT_MS)
      },
      (error: unknown) => {
        log.warn("Could not open the popup", { error })
        if (!gone) close()
      },
    )

    return () => {
      document.removeEventListener("visibilitychange", takeOffIfHidden)
      takeOff()
    }
  }, [])

  return (
    <div ref={slotRef} className="max-h-(--available-height)" style={{ height: height ?? 0 }} />
  )
}
