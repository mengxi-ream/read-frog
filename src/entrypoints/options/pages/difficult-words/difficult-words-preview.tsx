import type { ReactNode } from "react"
import type { PreviewPassage } from "../../components/preview-passage"
import { IconCheck } from "@tabler/icons-react"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import {
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewPointer,
  PreviewStage,
  PreviewTextLines,
} from "../../components/feature-preview"
import { getPreviewReading } from "../../components/preview-passage"

// The page's marks in the host theme's colours (assets/styles/host-theme.css): the tone for dark
// text on a light page, or for light text on a dark one, as the preview's page follows the theme.
const MARK_CLASS_NAME =
  "bg-(--rf-lemon-400)/45 dark:bg-(--rf-lemon-400)/30 dark:text-(--rf-lemon-100)"
const HOVERED_MARK_CLASS_NAME =
  "bg-(--rf-lemon-500)/70 dark:bg-(--rf-lemon-400)/46 dark:text-(--rf-lemon-50)"

/** The ✓ at the top right of the word under the pointer, grown into its "I know it" pill. */
function KnownPill() {
  return (
    <span className="absolute -right-2.5 bottom-[calc(100%-4px)] flex h-5 items-center rounded-full border border-(--rf-accent-edge) bg-(--rf-accent-hover) text-accent-foreground shadow-md">
      <span className="pl-2 text-xs leading-none font-medium whitespace-nowrap">
        {i18n.t("difficultWords.known")}
      </span>
      <span className="relative flex size-[18px] shrink-0 items-center justify-center">
        <IconCheck className="size-3" />
        <PreviewPointer className="top-3 left-3" />
      </span>
    </span>
  )
}

/** A line of the passage with its difficult words marked, and the pill on the one under the pointer. */
function MarkedLine({ line, passage }: { line: string; passage: PreviewPassage }) {
  const marks = [passage.word, ...passage.difficultWords]
    .map((word) => ({ word, at: line.indexOf(word) }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at)
  const parts: ReactNode[] = []
  let end = 0
  for (const { word, at } of marks) {
    parts.push(line.slice(end, at))
    parts.push(
      word === passage.word ? (
        <span key={word} className={cn("relative", HOVERED_MARK_CLASS_NAME)}>
          {word}
          <KnownPill />
        </span>
      ) : (
        <span key={word} className={MARK_CLASS_NAME}>
          {word}
        </span>
      ),
    )
    end = at + word.length
  }
  parts.push(line.slice(end))
  return <div>{parts}</div>
}

/** A page with the words its reader may not know marked, the pointer on one's "I know it" pill. */
export function DifficultWordsPreview() {
  const { passage } = getPreviewReading()

  return (
    <PreviewBackdrop role="img" aria-label={i18n.t("options.difficultWords.demoImageAlt")}>
      <PreviewStage>
        <PreviewBrowserWindow className="inset-x-[90px] top-[38px]">
          <div className="px-8 pt-[22px]" lang={passage.lang}>
            <div className="mb-3 text-xl font-semibold tracking-[-0.01em] text-neutral-950 dark:text-neutral-100">
              {passage.title}
            </div>
            <div className="text-[15px] leading-[26px] whitespace-nowrap">
              {passage.lines.map((line) => (
                <MarkedLine key={line} line={line} passage={passage} />
              ))}
            </div>
            <PreviewTextLines widths={[94, 88, 70]} className="pt-[18px]" />
          </div>
        </PreviewBrowserWindow>
      </PreviewStage>
    </PreviewBackdrop>
  )
}
