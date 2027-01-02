import type { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import type { APICallError } from "ai"
import { IconAlertCircle } from "@tabler/icons-react"
import { use, useRef, useState } from "react"
import { BuiltInAiRequestId } from "@/components/built-in-ai-request-id"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/base-ui/alert"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/base-ui/popover"
import { isExtensionContextInvalidatedError } from "@/utils/error/extension-context"
import { getBuiltInAiRequestId } from "@/utils/hosted-ai/request-id"
import { i18n } from "@/utils/i18n"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { cn } from "@/utils/styles/utils"

const TITLE = "Translation Error"

/**
 * In the browser's top layer. Among the page's own elements, a link card would cut the popup off,
 * the next post would cover it, and the portal's <div> would break the line of text it is in.
 */
const TOP_LAYER_PORTAL_PROPS: PopoverPrimitive.Portal.Props = {
  popover: "manual",
  ref: (portal) => portal?.showPopover?.(),
  className:
    "pointer-events-none fixed inset-0 m-0 size-full max-h-none max-w-none overflow-visible border-0 bg-transparent p-0 text-inherit",
}

/**
 * Only the screen. Base UI sees that what it positions isn't itself in the top layer, and would
 * still fit it into a card that has a transform.
 */
const NO_COLLISION_BOUNDARY: Element[] = []

export function ErrorButton({ error }: { error: APICallError }) {
  const shadowWrapper = use(ShadowWrapperContext)
  // A stale content script left behind by an extension update has no HTTP
  // exchange to report, so the status-code row would be a fabricated 500.
  const isContextInvalidated = isExtensionContextInvalidatedError(error)
  const requestId = getBuiltInAiRequestId(error)
  const isOpenByHoverRef = useRef(false)
  const [openedByKeyboard, setOpenedByKeyboard] = useState(false)

  return (
    <Popover
      onOpenChange={(open, details) => {
        // A mouse has opened it by hovering before it can click: the click must neither close it nor
        // keep it open once the mouse leaves.
        if (details.reason === "trigger-press" && isOpenByHoverRef.current) {
          details.cancel()
          return
        }
        isOpenByHoverRef.current = open && details.reason === "trigger-hover"
        if (open) {
          // Enter and Space make a click that counts no presses.
          setOpenedByKeyboard(details.reason === "trigger-press" && details.event.detail === 0)
        }
      }}
    >
      <PopoverTrigger
        openOnHover
        delay={0}
        aria-label={TITLE}
        // On a phone, theme.css has two buttons side by side share the gap between them. Base UI
        // puts a focus guard between these two while this is open, and the icon would then take the
        // taps on the retry button.
        className="touch:after:-start-0.5"
        // The page keeps the focus: with it here, Space would open this again instead of scrolling.
        onMouseDown={(event) => event.preventDefault()}
        render={<button type="button" />}
      >
        <IconAlertCircle className="size-4 cursor-pointer text-destructive hover:text-destructive/90" />
      </PopoverTrigger>
      <PopoverContent
        container={shadowWrapper}
        portalProps={TOP_LAYER_PORTAL_PROPS}
        positionerClassName="pointer-events-auto"
        collisionBoundary={NO_COLLISION_BOUNDARY}
        // Closing it hands the icon no focus either, unless the keyboard opened it. Not a function:
        // Base UI would then take the focus back from what was pressed on the page.
        finalFocus={openedByKeyboard}
        className={cn(
          "notranslate grid max-h-(--available-height) max-w-(--available-width) gap-0.5 overflow-y-auto p-4 touch:overscroll-contain",
          // Wide enough for a request id to sit on one line.
          requestId ? "w-[21rem]" : "w-64",
        )}
        render={<Alert />}
      >
        <IconAlertCircle className="size-4 text-destructive!" />
        <PopoverTitle render={<AlertTitle />}>{TITLE}</PopoverTitle>
        <AlertDescription>
          {!isContextInvalidated && <StatusCode statusCode={error.statusCode ?? 500} />}
          <p className="text-zinc-900 dark:text-zinc-100">
            {isContextInvalidated
              ? i18n.t("translation.extensionContextInvalidated")
              : error.message || "Something went wrong"}
          </p>
          {requestId && <BuiltInAiRequestId requestId={requestId} className="mt-2" />}
        </AlertDescription>
      </PopoverContent>
    </Popover>
  )
}

function StatusCode({ statusCode }: { statusCode: number }) {
  const getStatusCodeColor = (code: number) => {
    const firstDigit = Math.floor(code / 100)
    switch (firstDigit) {
      case 2:
        return "bg-success" // 2xx - Success
      case 3:
        return "bg-blue-500" // 3xx - Redirection
      case 4:
        return "bg-warning" // 4xx - Client Error
      case 5:
        return "bg-destructive" // 5xx - Server Error
      default:
        return "bg-gray-500" // Unknown
    }
  }

  return (
    <div className="mb-2 flex items-center gap-2">
      <div className={`h-2 w-2 rounded-full ${getStatusCodeColor(statusCode)}`} />
      <span className="text-sm font-medium">
        Status Code:
        {statusCode}
      </span>
    </div>
  )
}
