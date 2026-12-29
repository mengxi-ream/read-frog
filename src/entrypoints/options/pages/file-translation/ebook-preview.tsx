import {
  IconChevronLeft,
  IconChevronRight,
  IconLayoutSidebar,
  IconList,
  IconSettings,
} from "@tabler/icons-react"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import {
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewStage,
} from "../../components/feature-preview"

// Light: the website reader's sepia page and ink (packages/ebook/src/appearance.ts in the
// monorepo). Dark: a dark page, as the preview's browser window turns dark with the theme.
const PAGE = "bg-[#f1e7d0] dark:bg-[#26231e]"
const INK = "bg-[#5b4636]/22 dark:bg-white/14"

/** The book's text as bars in the page's ink; a paragraph's translation in the accent. */
function Lines({ widths, translation = false }: { widths: number[]; translation?: boolean }) {
  return (
    <div className="flex flex-col gap-[7px]">
      {widths.map((width, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- the bars never reorder, and two can share a width
          key={index}
          className={cn("h-[5px] rounded-full", translation ? "bg-accent/45" : INK)}
          style={{ width: `${width}%` }}
        />
      ))}
    </div>
  )
}

/** A paragraph, and under it its translation when it has one, as page translation shows it. */
function Paragraph({ text, translation }: { text: number[]; translation?: number[] }) {
  return (
    <div className="flex flex-col gap-[7px]">
      <Lines widths={text} />
      {translation && <Lines widths={translation} translation />}
    </div>
  )
}

/**
 * The website's EPUB reader with a book open on two pages: the reader's bar over a sepia spread,
 * and paragraphs with their translation under them. The last one isn't translated yet, as page
 * translation leaves what hasn't come into view.
 */
export function EbookPreview() {
  return (
    <PreviewBackdrop role="img" aria-label={i18n.t("options.ebooks.demoImageAlt")}>
      <PreviewStage>
        <PreviewBrowserWindow className="inset-x-[70px] top-[34px]">
          <div className="absolute inset-0 flex flex-col">
            <div className="flex h-9 shrink-0 items-center gap-2.5 border-b border-[#f0f0f0] px-3.5 text-[12px] text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
              <IconLayoutSidebar className="size-4" />
              <span className="h-3.5 w-px bg-neutral-200 dark:bg-neutral-700" />
              <span>{i18n.t("options.ebooks.title")}</span>
              <IconChevronRight className="size-3" />
              <span className="font-medium text-neutral-800 dark:text-neutral-200">
                Pride and Prejudice
              </span>
              <span className="ml-auto flex items-center gap-3">
                <IconList className="size-4" />
                <IconSettings className="size-4" />
              </span>
            </div>
            <div className={cn("relative flex-1", PAGE)}>
              <IconChevronLeft className="absolute top-1/2 left-2 size-4 -translate-y-1/2 text-[#5b4636]/40 dark:text-white/30" />
              <IconChevronRight className="absolute top-1/2 right-2 size-4 -translate-y-1/2 text-[#5b4636]/40 dark:text-white/30" />
              <div className="absolute inset-x-[34px] top-5 bottom-0 grid grid-cols-2 gap-[46px]">
                <div className="flex flex-col gap-4">
                  <span className="mx-auto my-1 block h-[7px] w-2/5 rounded-full bg-[#5b4636]/50 dark:bg-white/35" />
                  <Paragraph text={[92, 100, 100, 58]} translation={[96, 100, 44]} />
                  <Paragraph text={[92, 100, 74]} translation={[100, 62]} />
                </div>
                <div className="flex flex-col gap-4">
                  <Paragraph text={[92, 100, 100, 100, 36]} translation={[100, 100, 70]} />
                  <Paragraph text={[92, 100, 82]} />
                </div>
              </div>
              {/* The spine's shadow between the two pages. */}
              <span className="absolute inset-y-0 left-1/2 w-10 -translate-x-1/2 bg-[linear-gradient(90deg,transparent,rgb(91_70_54/0.12)_48%,rgb(91_70_54/0.12)_52%,transparent)] dark:bg-[linear-gradient(90deg,transparent,rgb(0_0_0/0.35)_48%,rgb(0_0_0/0.35)_52%,transparent)]" />
            </div>
          </div>
        </PreviewBrowserWindow>
      </PreviewStage>
    </PreviewBackdrop>
  )
}
