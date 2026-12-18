import type { PdfReadFailure } from "@/utils/pdf-reader-handoff/read-pdf"
import { PDF_READER_PATH } from "@read-frog/definitions"
import { IconLoader2, IconX } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useRef, useState } from "react"
import { browser } from "#imports"
import readFrogLogo from "@/assets/icons/read-frog.png?url&no-inline"
import { anchoredToastManager } from "@/components/ui/base-ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { env } from "@/env"
import { useIsFullscreen } from "@/hooks/use-is-fullscreen"
import { configAtom } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { CLEAR_OF_IN_PAGE_PANEL } from "@/utils/in-page-panel"
import { cn } from "@/utils/styles/utils"
import { shadowWrapper } from "../../main"
import { handOffThisPdf, isBrowserPdfViewer, openInReader } from "./hand-off"
import {
  PDF_VIEWER_BUTTON_CLASS_NAME,
  PDF_VIEWER_BUTTON_CLOSE_CLASS_NAME,
  PDF_VIEWER_BUTTON_CLOSE_ICON_CLASS_NAME,
  PDF_VIEWER_BUTTON_STYLE,
} from "./look"

const readFrogLogoUrl = new URL(readFrogLogo, browser.runtime.getURL("/")).href
const FAILURE_TOAST_ID = "pdf-viewer-button-failure"
const FAILURE_TOAST_TIMEOUT_MS = 10_000
/**
 * Once the reader page commits, this page and its timers are gone. A tab still
 * here this long after the click had its move stopped (Stop or Esc while the
 * reader loaded), so the button works again.
 */
export const OPENING_FALLBACK_MS = 10_000

/**
 * Below the viewer's own toolbar, 16px clear of it: Chrome's is 56px tall,
 * Edge's 40px plus a 1px border (measured in Chrome 157 and Edge 158).
 */
export function getPdfViewerButtonTop(userAgent: string): number {
  return /\bEdg\//.test(userAgent) ? 56 : 72
}

const FAILURE_MESSAGE_KEYS = {
  too_large: "pdfViewerButton.tooLarge",
  not_pdf: "pdfViewerButton.failed",
  failed: "pdfViewerButton.failed",
} as const satisfies Record<PdfReadFailure, string>

// The link sits in the message, not beside it as the toast's action, so the
// message gets the toast's full width.
function FailureMessage({ reason }: { reason: PdfReadFailure }) {
  return (
    <span>
      {i18n.t(FAILURE_MESSAGE_KEYS[reason])}{" "}
      <a
        href={new URL(PDF_READER_PATH, env.WXT_WEBSITE_URL).href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary underline underline-offset-2"
        onClick={() => anchoredToastManager.close(FAILURE_TOAST_ID)}
      >
        {i18n.t("pdfViewerButton.openReader")}
      </a>
    </span>
  )
}

/**
 * "Open in Read Frog", over the browser's own PDF viewer: the extension can't
 * reach into that viewer, so the button hands the PDF to the website's reader,
 * where the selection toolbar works. Its × hides it until the page reloads;
 * the File Translation options page turns it off, and so does simple mode
 * with File Translation.
 */
export default function PdfViewerButton() {
  const config = useAtomValue(configAtom)
  const isFullscreen = useIsFullscreen()
  const [isHidden, setIsHidden] = useState(false)
  const [isOpening, setIsOpening] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)

  if (
    !config.fileTranslation.enabled ||
    !config.pdf.viewerButton ||
    isHidden ||
    isFullscreen ||
    !isBrowserPdfViewer()
  ) {
    return null
  }

  const showFailure = (reason: PdfReadFailure) => {
    if (!buttonRef.current) return
    anchoredToastManager.add({
      id: FAILURE_TOAST_ID,
      positionerProps: { anchor: buttonRef.current, side: "bottom", align: "end", sideOffset: 8 },
      type: "error",
      timeout: FAILURE_TOAST_TIMEOUT_MS,
      title: <FailureMessage reason={reason} />,
    })
  }

  const handleClick = async () => {
    if (isOpening) return
    anchoredToastManager.close(FAILURE_TOAST_ID)
    setIsOpening(true)
    const result = await handOffThisPdf()
    if (result.ok) {
      // Stays "Opening…" while the tab moves on.
      openInReader(result.handoffId)
      setTimeout(() => setIsOpening(false), OPENING_FALLBACK_MS)
      return
    }
    setIsOpening(false)
    showFailure(result.reason)
  }

  return (
    <div
      data-testid="pdf-viewer-button"
      // While it opens, the pointer passes through the button to here, so it
      // shows no hover or press and keeps the busy cursor.
      className={cn(
        "group fixed right-6 z-2147483647 print:hidden",
        isOpening && "cursor-progress",
      )}
      style={{
        top: getPdfViewerButtonTop(navigator.userAgent),
        marginRight: CLEAR_OF_IN_PAGE_PANEL,
      }}
    >
      {/* What the reader offers, under the button on hover or focus; not while it opens. */}
      <Tooltip disabled={isOpening}>
        <TooltipTrigger
          ref={buttonRef}
          render={
            <button
              type="button"
              aria-busy={isOpening}
              className={cn(
                PDF_VIEWER_BUTTON_CLASS_NAME,
                isOpening ? "pointer-events-none" : "cursor-pointer",
              )}
              style={PDF_VIEWER_BUTTON_STYLE}
              onClick={() => void handleClick()}
            />
          }
        >
          {isOpening ? (
            <IconLoader2 aria-hidden className="size-5 animate-spin" />
          ) : (
            <img src={readFrogLogoUrl} alt="" className="size-5 rounded-full" />
          )}
          {i18n.t(isOpening ? "pdfViewerButton.opening" : "pdfViewerButton.open")}
        </TooltipTrigger>
        <TooltipContent
          container={shadowWrapper ?? document.body}
          side="bottom"
          align="end"
          sideOffset={8}
          // Sized by its text, up to the tooltip's max width: near the right
          // edge the positioner would otherwise shrink to the space left of it.
          className="notranslate pointer-events-none w-max"
          positionerClassName="pointer-events-none w-max"
        >
          {i18n.t("pdfViewerButton.readerHint")}
        </TooltipContent>
      </Tooltip>
      {!isOpening && (
        <button
          type="button"
          aria-label={i18n.t("pdfViewerButton.hide")}
          title={i18n.t("pdfViewerButton.hide")}
          className={cn(
            PDF_VIEWER_BUTTON_CLOSE_CLASS_NAME,
            "hidden cursor-pointer group-focus-within:block group-hover:block",
          )}
          onClick={() => {
            anchoredToastManager.close(FAILURE_TOAST_ID)
            setIsHidden(true)
          }}
        >
          <IconX className={PDF_VIEWER_BUTTON_CLOSE_ICON_CLASS_NAME} />
        </button>
      )}
    </div>
  )
}
