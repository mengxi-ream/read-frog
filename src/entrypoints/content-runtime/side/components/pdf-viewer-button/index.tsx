import type { ReactNode } from "react"
import type { PdfReadFailure } from "@/utils/pdf-reader-handoff/read-pdf"
import type { PdfHandoffTarget } from "@/utils/pdf-reader-handoff/viewer-button"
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
import { PDF_TRANSLATION_PATH } from "@/utils/pdf-reader-handoff/viewer-button"
import { cn } from "@/utils/styles/utils"
import { shadowWrapper } from "../../main"
import { handOffThisPdf, isBrowserPdfViewer, openHandoff } from "./hand-off"
import {
  PDF_VIEWER_BUTTON_CLASS_NAME,
  PDF_VIEWER_BUTTON_CLOSE_CLASS_NAME,
  PDF_VIEWER_BUTTON_CLOSE_ICON_CLASS_NAME,
  PDF_VIEWER_BUTTON_DIVIDER_CLASS_NAME,
  PDF_VIEWER_BUTTON_HALF_CLASS_NAME,
  PDF_VIEWER_BUTTON_READ_CLASS_NAME,
  PDF_VIEWER_BUTTON_STYLE,
  PDF_VIEWER_BUTTON_TRANSLATE_CLASS_NAME,
} from "./look"

const readFrogLogoUrl = new URL(readFrogLogo, browser.runtime.getURL("/")).href
const FAILURE_TOAST_ID = "pdf-viewer-button-failure"
const FAILURE_TOAST_TIMEOUT_MS = 10_000
/**
 * Once the website's page commits, this page and its timers are gone. A tab
 * still here this long after the click had its move stopped (Stop or Esc while
 * the page loaded), so the button works again.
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
  read: {
    too_large: "pdfViewerButton.tooLarge",
    not_pdf: "pdfViewerButton.failed",
    failed: "pdfViewerButton.failed",
  },
  translate: {
    too_large: "pdfViewerButton.translateTooLarge",
    not_pdf: "pdfViewerButton.translateFailed",
    failed: "pdfViewerButton.translateFailed",
  },
} as const satisfies Record<PdfHandoffTarget, Record<PdfReadFailure, string>>

// The link sits in the message, not beside it as the toast's action, so the
// message gets the toast's full width. A PDF too large to translate gets no
// link: the website would turn it away too, and Read is right beside it.
function FailureMessage({ target, reason }: { target: PdfHandoffTarget; reason: PdfReadFailure }) {
  const link =
    target === "read"
      ? { path: PDF_READER_PATH, label: i18n.t("pdfViewerButton.openReader") }
      : reason === "too_large"
        ? null
        : { path: PDF_TRANSLATION_PATH, label: i18n.t("pdfViewerButton.openTranslation") }
  return (
    <span>
      {i18n.t(FAILURE_MESSAGE_KEYS[target][reason])}
      {link && (
        <>
          {" "}
          <a
            href={new URL(link.path, env.WXT_WEBSITE_URL).href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-2"
            onClick={() => anchoredToastManager.close(FAILURE_TOAST_ID)}
          >
            {link.label}
          </a>
        </>
      )}
    </span>
  )
}

/**
 * Translate | Read, over the browser's own PDF viewer: the extension can't
 * reach into that viewer, so each half hands the PDF to a page of the website,
 * PDF translation or the PDF reader, where the selection toolbar works. Its ×
 * hides it until the page reloads; the File Translation options page turns it
 * off, and so does simple mode with File Translation.
 */
export default function PdfViewerButton() {
  const config = useAtomValue(configAtom)
  const isFullscreen = useIsFullscreen()
  const [isHidden, setIsHidden] = useState(false)
  // The half whose PDF is on its way, while the tab moves on.
  const [opening, setOpening] = useState<PdfHandoffTarget | null>(null)
  const halves = useRef<Record<PdfHandoffTarget, HTMLButtonElement | null>>({
    translate: null,
    read: null,
  })

  if (
    !config.fileTranslation.enabled ||
    !config.pdf.viewerButton ||
    isHidden ||
    isFullscreen ||
    !isBrowserPdfViewer()
  ) {
    return null
  }

  const showFailure = (target: PdfHandoffTarget, reason: PdfReadFailure) => {
    const anchor = halves.current[target]
    if (!anchor) return
    anchoredToastManager.add({
      id: FAILURE_TOAST_ID,
      positionerProps: { anchor, side: "bottom", align: "end", sideOffset: 8 },
      type: "error",
      timeout: FAILURE_TOAST_TIMEOUT_MS,
      title: <FailureMessage target={target} reason={reason} />,
    })
  }

  const handleClick = async (target: PdfHandoffTarget) => {
    if (opening) return
    anchoredToastManager.close(FAILURE_TOAST_ID)
    setOpening(target)
    const result = await handOffThisPdf(target)
    if (result.ok) {
      // Stays "Opening…" while the tab moves on.
      openHandoff(target, result.handoffId)
      setTimeout(() => setOpening(null), OPENING_FALLBACK_MS)
      return
    }
    setOpening(null)
    showFailure(target, result.reason)
  }

  const renderHalf = (
    target: PdfHandoffTarget,
    className: string,
    content: ReactNode,
    hint: string,
  ) => (
    // What the page it goes to offers, under the half on hover or focus; not while one opens.
    <Tooltip disabled={opening !== null}>
      <TooltipTrigger
        ref={(element: HTMLButtonElement | null) => {
          halves.current[target] = element
        }}
        render={
          <button
            type="button"
            aria-busy={opening === target}
            className={cn(
              PDF_VIEWER_BUTTON_HALF_CLASS_NAME,
              className,
              opening ? "pointer-events-none" : "cursor-pointer",
            )}
            onClick={() => void handleClick(target)}
          />
        }
      >
        {opening === target ? (
          <>
            <IconLoader2 aria-hidden className="size-5 animate-spin" />
            {i18n.t("pdfViewerButton.opening")}
          </>
        ) : (
          content
        )}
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
        {hint}
      </TooltipContent>
    </Tooltip>
  )

  return (
    <div
      data-testid="pdf-viewer-button"
      // While one opens, the pointer passes through both halves to here, so
      // they show no hover or press and keep the busy cursor.
      className={cn("group fixed right-6 z-2147483647 print:hidden", opening && "cursor-progress")}
      style={{
        top: getPdfViewerButtonTop(navigator.userAgent),
        marginRight: CLEAR_OF_IN_PAGE_PANEL,
      }}
    >
      <div
        role="group"
        aria-label={i18n.t("name")}
        className={PDF_VIEWER_BUTTON_CLASS_NAME}
        style={PDF_VIEWER_BUTTON_STYLE}
      >
        {renderHalf(
          "translate",
          PDF_VIEWER_BUTTON_TRANSLATE_CLASS_NAME,
          <>
            <img src={readFrogLogoUrl} alt="" className="size-5 rounded-full" />
            {i18n.t("pdfViewerButton.translate")}
          </>,
          i18n.t("pdfViewerButton.translateHint"),
        )}
        <span aria-hidden className={PDF_VIEWER_BUTTON_DIVIDER_CLASS_NAME} />
        {renderHalf(
          "read",
          PDF_VIEWER_BUTTON_READ_CLASS_NAME,
          i18n.t("pdfViewerButton.read"),
          i18n.t("pdfViewerButton.readerHint"),
        )}
      </div>
      {!opening && (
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
