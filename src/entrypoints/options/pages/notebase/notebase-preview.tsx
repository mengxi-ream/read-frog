import type { CSSProperties, ReactNode } from "react"
import {
  IconChartBar,
  IconEye,
  IconFileText,
  IconPlayerPlay,
  IconPlus,
  IconTemplate,
  IconVolume,
} from "@tabler/icons-react"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import {
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewStage,
} from "../../components/feature-preview"
import { getNotebaseScene } from "../../components/notebase-scene"

// One 8-second loop on the review card: the answer is hidden, it opens and the ratings take the
// place of Reveal Answer, Good is pressed, then the answer fades out and the hidden card fades
// back, so the loop starts where it ended. With reduced motion the animations are dropped and each
// element shows its own style: the opened answer and the ratings.
const LOOP = "8s ease-out infinite"
const LOOP_CSS = `
@keyframes rf-notebase-hidden { 0%, 26% { opacity: 1 } 28%, 96% { opacity: 0 } 100% { opacity: 1 } }
@keyframes rf-notebase-answer { 0%, 26% { opacity: 0 } 30%, 92% { opacity: 1 } 96%, 100% { opacity: 0 } }
@keyframes rf-notebase-press { 0%, 54% { transform: none } 56%, 60% { transform: scale(0.95) } 63%, 100% { transform: none } }
@media (prefers-reduced-motion: reduce) { .rf-notebase-preview * { animation: none !important } .rf-notebase-hidden { opacity: 0 } }
`
const loop = (name: string): CSSProperties => ({ animation: `rf-notebase-${name} ${LOOP} both` })

const MUTED = "text-neutral-500 dark:text-neutral-400"
const LINE = "border-[#ededed] dark:border-neutral-800"
/** The website's filled buttons: black in light, white in dark. */
const FILLED = "bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900"

/** A shortcut key on a website button. */
function Key({ children, onFilled }: { children: ReactNode; onFilled?: boolean }) {
  return (
    <span
      className={cn(
        "rounded-[4px] px-1 text-[10px] leading-[15px] font-medium",
        onFilled
          ? "bg-white/90 text-neutral-800 dark:bg-neutral-900/90 dark:text-neutral-200"
          : "text-[#e5484d]/70",
      )}
    >
      {children}
    </span>
  )
}

/** The website's notebase page: its name and Review button, its tabs, the notes as a table. */
function NotesWindow() {
  const scene = getNotebaseScene()
  const cell = cn("truncate border-r px-2.5 py-[5px] last:border-r-0", LINE)
  const tab = "flex shrink-0 items-center gap-1 px-2 py-[3px]"
  return (
    <PreviewBrowserWindow className="top-[36px] left-[28px] w-[282px]">
      <div className="flex h-full flex-col px-4 pt-3 text-[11.5px]">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[15px] font-bold">{scene.notebaseName}</span>
          <span className="flex shrink-0 items-center gap-1 rounded-md bg-[#4b7bec] px-2 py-1 text-[11px] font-medium text-white">
            <IconPlayerPlay className="size-3" />
            {scene.review}
          </span>
        </div>
        <div
          className={cn("mt-2 mb-2 flex shrink-0 items-center overflow-hidden text-[11px]", MUTED)}
        >
          <span
            className={cn(
              tab,
              "rounded-full bg-[#efefef] font-medium text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200",
            )}
          >
            <IconFileText className="size-3" />
            {scene.notesTab}
            <span className="rounded-full border border-[#e3e3e3] bg-white px-1 text-[9.5px] dark:border-neutral-700 dark:bg-neutral-900">
              36
            </span>
          </span>
          <span className={tab}>
            <IconTemplate className="size-3" />
            {scene.templatesTab}
          </span>
          <span className={tab}>
            <IconChartBar className="size-3" />
            {scene.statisticsTab}
          </span>
        </div>
        <div className={cn("grid grid-cols-2 border-b font-medium", LINE)}>
          {[scene.wordField, scene.meaningField].map((field) => (
            <span key={field} className={cell}>
              <span className="mr-1.5 text-[9.5px] text-neutral-400">Aa</span>
              {field}
            </span>
          ))}
        </div>
        {scene.notes.map(({ term, meaning }) => (
          <div key={term} className={cn("grid grid-cols-2 border-b", LINE)}>
            <span className={cell}>{term}</span>
            <span className={cell}>{meaning}</span>
          </div>
        ))}
        <span className={cn("flex items-center gap-1.5 px-2.5 py-1.5 text-[11px]", MUTED)}>
          <IconPlus className="size-3" />
          {scene.newNote}
        </span>
      </div>
    </PreviewBrowserWindow>
  )
}

/**
 * The website's review page with one of the notes as a card: the word and the sentence it was
 * saved from, the answer under a rule, and below the card the four ratings, each with the interval
 * it would set above it.
 */
function ReviewWindow() {
  const scene = getNotebaseScene()
  const { card } = scene
  return (
    <PreviewBrowserWindow className="top-[26px] right-[24px] z-10 w-[372px]">
      <div className="flex h-full flex-col px-4 pt-5">
        <div className="relative rounded-xl border border-[#e8e8e8] bg-white shadow-[0_8px_22px_-14px_rgb(0_0_0/0.22)] dark:border-neutral-700 dark:bg-[#232323]">
          <span className="absolute -top-2 left-3 rounded-full border border-[#e3e3e3] bg-white px-1.5 text-[10px] leading-[15px] font-medium dark:border-neutral-700 dark:bg-[#232323]">
            {scene.template}
          </span>
          <div className="flex flex-col items-center gap-1.5 px-5 pt-5 pb-3.5 text-center">
            <span className="flex items-center gap-1.5">
              <span className="text-[20px] leading-none font-bold">{card.term}</span>
              <IconVolume className={cn("size-3.5", MUTED)} />
            </span>
            <span className={cn("flex items-center gap-1 text-[11px] leading-[15px]", MUTED)}>
              <span>
                {card.sentence[0]}
                <b className="text-neutral-900 dark:text-neutral-100">{card.term}</b>
                {card.sentence[1]}
              </span>
              <IconVolume className="size-3 shrink-0" />
            </span>
          </div>
          <div className={cn("relative h-[76px] border-t", LINE)}>
            <span
              className={cn(
                "rf-notebase-hidden absolute inset-0 flex items-center justify-center text-[11px]",
                MUTED,
              )}
              style={{ animation: `rf-notebase-hidden ${LOOP} both` }}
            >
              {scene.answerHidden}
            </span>
            <div
              className="flex h-full flex-col justify-center gap-1.5 px-5"
              style={loop("answer")}
            >
              <span className={cn("flex items-center gap-1.5 text-[11px]", MUTED)}>
                {card.phonetic} <i>{card.partOfSpeech}</i>
                <span className="rounded-full border border-[#e3e3e3] px-1.5 text-[9.5px] not-italic dark:border-neutral-700">
                  {card.level}
                </span>
              </span>
              <span className="text-[13px] font-semibold">{card.answer}</span>
            </div>
          </div>
        </div>
        <div className="relative mt-[18px]">
          <div className="grid grid-cols-4 gap-1.5" style={loop("answer")}>
            {scene.ratings.map((rating, index) => {
              const again = index === 0
              return (
                <div key={rating} className="flex min-w-0 flex-col items-center gap-[5px]">
                  <span className={cn("text-[10px] leading-3", MUTED)}>
                    {scene.intervals[index]}
                  </span>
                  <span
                    className={cn(
                      "flex h-[30px] w-full items-center justify-center gap-1.5 rounded-lg px-1 text-[11.5px] font-medium whitespace-nowrap",
                      again ? "bg-[#fdeeee] text-[#e5484d] dark:bg-[#3a1d1f]" : FILLED,
                    )}
                    style={index === 2 ? loop("press") : undefined}
                  >
                    <span className="truncate">{rating}</span>
                    <Key onFilled={!again}>{index + 1}</Key>
                  </span>
                </div>
              )
            })}
          </div>
          <span
            className={cn(
              "rf-notebase-hidden absolute inset-x-0 bottom-0 flex h-[30px] items-center justify-center gap-1.5 rounded-lg text-[11.5px] font-medium",
              FILLED,
            )}
            style={{ animation: `rf-notebase-hidden ${LOOP} both` }}
          >
            <IconEye className="size-3.5" />
            {scene.revealAnswer}
            <Key onFilled>Space</Key>
          </span>
        </div>
      </div>
    </PreviewBrowserWindow>
  )
}

/**
 * The website's notebase beside its review page: the words a student saved from an article, and
 * one of them coming back as a card.
 */
export function NotebasePreview() {
  return (
    <PreviewBackdrop
      role="img"
      aria-label={i18n.t("options.notebase.demoImageAlt")}
      className="rf-notebase-preview"
    >
      <style>{LOOP_CSS}</style>
      <PreviewStage>
        <NotesWindow />
        <ReviewWindow />
      </PreviewStage>
    </PreviewBackdrop>
  )
}
