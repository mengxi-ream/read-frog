import { IconDotsVertical, IconDownload, IconMenu2, IconPrinter, IconX } from "@tabler/icons-react"
import readFrogLogo from "@/assets/icons/read-frog.png"
import {
  PDF_VIEWER_BUTTON_CLASS_NAME,
  PDF_VIEWER_BUTTON_CLOSE_CLASS_NAME,
  PDF_VIEWER_BUTTON_CLOSE_ICON_CLASS_NAME,
  PDF_VIEWER_BUTTON_STYLE,
} from "@/entrypoints/content-runtime/side/components/pdf-viewer-button/look"
import { i18n } from "@/utils/i18n"
import {
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewPointer,
  PreviewStage,
} from "../../components/feature-preview"

/** Grey bars standing in for a paper's text, one per width (a percentage of the column). */
function PaperLines({ widths }: { widths: number[] }) {
  return (
    <div className="flex flex-col gap-[7px]">
      {widths.map((width, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- the bars never reorder, and two can share a width
          key={index}
          className="h-[5px] rounded-full bg-neutral-200"
          style={{ width: `${width}%` }}
        />
      ))}
    </div>
  )
}

/**
 * The browser's own PDF viewer, its dark toolbar over a paper, with the "Open in Read Frog"
 * button below the toolbar at the top right and the pointer on it, so its × and its hint show.
 */
export function PdfPreview() {
  return (
    <PreviewBackdrop role="img" aria-label={i18n.t("options.pdf.demoImageAlt")}>
      <PreviewStage>
        <PreviewBrowserWindow className="inset-x-[90px] top-[38px]">
          <div className="absolute inset-0 bg-[#282828]">
            <div className="flex h-9 items-center gap-3 bg-[#3c3c3c] px-3.5 text-neutral-200">
              <IconMenu2 className="size-4" strokeWidth={1.8} />
              <span className="text-[12px] font-medium">attention-is-all-you-need.pdf</span>
              <span className="ml-auto flex items-center gap-3.5">
                <IconDownload className="size-4" strokeWidth={1.8} />
                <IconPrinter className="size-4" strokeWidth={1.8} />
                <IconDotsVertical className="size-4" strokeWidth={1.8} />
              </span>
            </div>
            <div className="absolute inset-x-[112px] top-[54px] bottom-0 rounded-t-[2px] bg-white px-7 pt-6">
              <div className="mx-auto mb-2 h-2 w-3/5 rounded-full bg-neutral-700" />
              <div className="mx-auto mb-5 h-[5px] w-2/5 rounded-full bg-neutral-300" />
              <div className="grid grid-cols-2 gap-5">
                <PaperLines widths={[100, 96, 100, 92, 100, 64, 100, 98, 100]} />
                <PaperLines widths={[100, 100, 94, 100, 70, 100, 97, 100, 88]} />
              </div>
            </div>
            <div className="absolute top-[50px] right-4">
              <span className={PDF_VIEWER_BUTTON_CLASS_NAME} style={PDF_VIEWER_BUTTON_STYLE}>
                <img src={readFrogLogo} alt="" className="size-5 rounded-full" />
                {i18n.t("pdfViewerButton.open")}
              </span>
              <span className={PDF_VIEWER_BUTTON_CLOSE_CLASS_NAME}>
                <IconX className={PDF_VIEWER_BUTTON_CLOSE_ICON_CLASS_NAME} />
              </span>
              <PreviewPointer className="top-5 left-[46%]" />
              {/* The hint the button shows on hover, as the Tooltip draws it. */}
              <span className="absolute top-full right-0 mt-2 w-max max-w-xs rounded-md bg-foreground px-3 py-1.5 text-xs text-background">
                {i18n.t("pdfViewerButton.readerHint")}
              </span>
            </div>
          </div>
        </PreviewBrowserWindow>
      </PreviewStage>
    </PreviewBackdrop>
  )
}
