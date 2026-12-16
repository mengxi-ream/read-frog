import type { DictionarySlot } from "@read-frog/layout-engine/presets"
import type { SelectionToolbarCustomActionSampleData } from "@/types/config/selection-toolbar"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { IconPin, IconX } from "@tabler/icons-react"
import { useMemo } from "react"
import { Icon } from "@/components/icon"
import { CustomActionLayoutView } from "@/components/layout-host/custom-action-layout-view"
import { useTheme } from "@/components/providers/theme-provider"
import { Button } from "@/components/ui/base-ui/button"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { createDefaultDictionaryAction } from "@/utils/constants/config"
import { getUiLocale, i18n } from "@/utils/i18n"
import { langCodeOfLocale } from "@/utils/layout-host/labels"
import { createLayoutSampleData, layoutSampleValues } from "@/utils/layout-host/sample"
import { getDictionarySlots } from "@/utils/layout-host/slots"
import { cn } from "@/utils/styles/utils"
import {
  PREVIEW_SELECTION_CLASS_NAME,
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewPointer,
  PreviewStage,
} from "../../components/feature-preview"
import { LayoutPreviewFrame } from "../custom-actions/action-config-form/layout-preview-frame"

/**
 * A French word looked up by an English reader, for an English UI, which reads French
 * (preview-passage.ts). The layout preview's samples, which the other languages use, follow the
 * target language and give an English reader a Chinese word.
 */
const FRENCH_LOOKUP: { selection: string; values: Record<DictionarySlot, string> } = {
  selection: "éphémère",
  values: {
    term: "éphémère",
    phonetic: "/e.fe.mɛʁ/",
    partOfSpeech: "adjective",
    definition: "short-lived; lasting only a very short time",
    context: "La beauté éphémère des cerisiers en fleurs nous rappelle de chérir chaque instant.",
    contextTerm: '[{"text":"éphémère"}]',
    contextTranslation:
      "The fleeting beauty of cherry blossoms reminds us to cherish every moment.",
    difficulty: "C1",
    memoryTips:
      "Origin: from Greek ephēmeros, “lasting a day”, like English ephemeral\nCollocation: un succès éphémère = a short-lived success",
  },
}

function dictionarySampleData(
  outputSchema: Parameters<typeof getDictionarySlots>[0],
  locale: SupportedUiLocale,
): SelectionToolbarCustomActionSampleData {
  if (locale !== "en") return createLayoutSampleData(outputSchema, langCodeOfLocale(locale))
  const values: Record<string, string> = {}
  for (const [slot, field] of Object.entries(getDictionarySlots(outputSchema))) {
    if (field) values[field.id] = FRENCH_LOOKUP.values[slot as DictionarySlot]
  }
  return { selection: FRENCH_LOOKUP.selection, targetCode: "en", values }
}

/**
 * The built-in Dictionary's answer for a reader of the UI language: the looked-up word's sentence
 * is the original's text, and its translation the translated page's.
 */
function useDictionarySample() {
  const locale = getUiLocale()
  return useMemo(() => {
    const action = createDefaultDictionaryAction()
    const sampleData = dictionarySampleData(action.outputSchema, locale)
    const slots = getDictionarySlots(action.outputSchema)
    const valueOf = (id: string | undefined) => (id ? (sampleData.values[id] ?? "") : "")
    return {
      action,
      sampleData,
      values: layoutSampleValues(sampleData, action.outputSchema),
      sentence: valueOf(slots.context?.id),
      sentenceTranslation: valueOf(slots.contextTranslation?.id),
    }
  }, [locale])
}

type DictionarySample = ReturnType<typeof useDictionarySample>

/** Grey bars standing in for a paper's text, one per width (a percentage of the column). */
function PaperLines({
  widths,
  className,
  barClassName = "h-[5px] bg-neutral-200 dark:bg-neutral-700",
}: {
  widths: number[]
  className?: string
  barClassName?: string
}) {
  return (
    <div className={cn("flex flex-col gap-[7px]", className)}>
      {widths.map((width, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- the bars never reorder, and two can share a width
          key={index}
          className={cn("rounded-full", barClassName)}
          style={{ width: `${width}%` }}
        />
      ))}
    </div>
  )
}

/** The paper's title and its authors. */
function PaperHeading({ titleWidth }: { titleWidth: number }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-5 pt-4 pb-3">
      <PaperLines
        widths={[titleWidth]}
        className="w-full items-center"
        barClassName="h-[7px] bg-neutral-700 dark:bg-neutral-300"
      />
      <PaperLines
        widths={[44]}
        className="w-full items-center"
        barClassName="h-[4px] bg-neutral-200 dark:bg-neutral-700"
      />
    </div>
  )
}

/** A numbered formula, centred like a paper sets one. */
function Formula() {
  return (
    <div className="relative my-2.5 text-center font-serif text-[12px] text-neutral-700 dark:text-neutral-300">
      <span className="italic">
        f(t) = Σ<sub className="text-[8px]">i</sub> w<sub className="text-[8px]">i</sub> e
        <sup className="text-[8px]">−λt</sup>
      </span>
      <span className="absolute top-1/2 right-0 -translate-y-1/2 text-[9px] text-neutral-400">
        (1)
      </span>
    </div>
  )
}

/** A figure, hills under a sun, with its caption under it. */
function Figure({ captionWidth }: { captionWidth: number }) {
  return (
    <div className="mt-3 flex flex-col items-center gap-1.5">
      <div className="relative h-[58px] w-[70%] overflow-hidden rounded-[2px] bg-[#eaf1f8] dark:bg-[#24303b]">
        <span className="absolute top-2 right-4 size-3 rounded-full bg-[#f4c27a] dark:bg-[#b98d4f]" />
        <span className="absolute -bottom-6 -left-3 h-12 w-24 rounded-[50%] bg-[#b9d3a8] dark:bg-[#3f5a3a]" />
        <span className="absolute -right-4 -bottom-7 h-14 w-28 rounded-[50%] bg-[#9fc08f] dark:bg-[#35502f]" />
      </div>
      <PaperLines
        widths={[captionWidth]}
        className="w-[60%] items-center"
        barClassName="h-[4px] bg-neutral-200 dark:bg-neutral-700"
      />
    </div>
  )
}

/** What follows the sentence on a page; the same on both, as the translation keeps the layout. */
function PaperBody({
  lines,
  linesAfterFormula,
  captionWidth,
}: {
  lines: number[]
  linesAfterFormula: number[]
  captionWidth: number
}) {
  // The bottom padding runs the page on past the window's bottom edge.
  return (
    <div className="px-5 pt-[7px] pb-24">
      <PaperLines widths={lines} />
      <Formula />
      <PaperLines widths={linesAfterFormula} />
      <Figure captionWidth={captionWidth} />
    </div>
  )
}

/** The sentence with the looked-up word selected, and the pointer where the drag ended. */
function SelectedSentence({ text, selection }: { text: string; selection: string }) {
  const at = text.indexOf(selection)
  if (at < 0) return text
  return (
    <>
      {text.slice(0, at)}
      <span className={PREVIEW_SELECTION_CLASS_NAME}>
        {selection}
        <PreviewPointer className="top-[55%] left-[calc(100%-3px)] z-20" />
      </span>
      {text.slice(at + selection.length)}
    </>
  )
}

/**
 * The Dictionary's window as the selection opens it: its header, and the production card filled
 * with the sample answer, inside a replica of the overlay root so the card's styles resolve as in
 * the page.
 */
function DictionaryWindow({ sample }: { sample: DictionarySample }) {
  const { theme } = useTheme()
  const { action, sampleData, values } = sample
  return (
    // The frame clips to its padding box, so the padding leaves the window's shadow room.
    <LayoutPreviewFrame theme={theme} className="-m-6 p-6">
      <div className="flex w-[330px] flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-4.5 shrink-0 text-muted-foreground [&>svg]:size-full">
              <Icon icon={action.icon} />
            </span>
            <span className="truncate text-base font-semibold">{action.name}</span>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost-secondary" size="icon-sm" tabIndex={-1}>
              <IconPin />
            </Button>
            <Button variant="ghost-secondary" size="icon-sm" tabIndex={-1}>
              <IconX />
            </Button>
          </div>
        </div>
        <div className="p-4">
          <CustomActionLayoutView
            source={action.layout ?? ""}
            outputSchema={action.outputSchema}
            value={values}
            selection={sampleData.selection}
            targetCode={sampleData.targetCode}
            status="done"
            theme={theme}
            speakSurface={ANALYTICS_SURFACE.TTS_SETTINGS}
          />
        </div>
      </div>
    </LayoutPreviewFrame>
  )
}

const SHEET_CLASS_NAME =
  "row-span-full rounded-[2px] bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.06),0_1px_3px_rgb(0_0_0/0.08)] dark:bg-[#2a2a2a] dark:shadow-[0_0_0_1px_rgb(255_255_255/0.06)]"
const SENTENCE_CLASS_NAME = "px-5 font-serif text-[10.5px] leading-[15px]"

/**
 * The website's PDF translation, the top of a paper and its translation side by side with the
 * formula and figure in the same places, and a word looked up in the Dictionary. The pages are one
 * grid, so the row with the sentences takes the taller one's height in any language and the window
 * opens under both. It stands over the middle, so the formula and the figure show on either side.
 */
export function PdfPreview() {
  const sample = useDictionarySample()
  return (
    <PreviewBackdrop role="img" aria-label={i18n.t("options.pdf.demoImageAlt")}>
      <PreviewStage>
        <PreviewBrowserWindow className="inset-x-[48px] top-[28px]">
          <div className="absolute inset-0 bg-[#f0f0f0] dark:bg-[#171717]">
            <div className="absolute top-3 left-1/2 grid -translate-x-1/2 grid-cols-[262px_262px] grid-rows-[repeat(4,auto)] gap-x-2.5 text-neutral-800 dark:text-neutral-200">
              <span className={cn(SHEET_CLASS_NAME, "col-start-1")} />
              <span className={cn(SHEET_CLASS_NAME, "col-start-2")} />
              <div className="col-start-1 row-start-1">
                <PaperHeading titleWidth={78} />
              </div>
              <div className="col-start-2 row-start-1">
                <PaperHeading titleWidth={64} />
              </div>
              <p className={cn(SENTENCE_CLASS_NAME, "col-start-1 row-start-2")}>
                <SelectedSentence text={sample.sentence} selection={sample.sampleData.selection} />
              </p>
              <p className={cn(SENTENCE_CLASS_NAME, "col-start-2 row-start-2")}>
                {sample.sentenceTranslation}
              </p>
              <div className="relative col-span-full row-start-3">
                <div className="absolute top-1.5 left-1/2 z-10 -translate-x-1/2">
                  <div className="[zoom:0.72]">
                    <DictionaryWindow sample={sample} />
                  </div>
                </div>
              </div>
              <div className="col-start-1 row-start-4">
                <PaperBody
                  lines={[100, 96, 100, 62]}
                  linesAfterFormula={[100, 92, 70]}
                  captionWidth={80}
                />
              </div>
              <div className="col-start-2 row-start-4">
                <PaperBody
                  lines={[100, 90, 100, 54]}
                  linesAfterFormula={[100, 86, 64]}
                  captionWidth={70}
                />
              </div>
            </div>
          </div>
        </PreviewBrowserWindow>
      </PreviewStage>
    </PreviewBackdrop>
  )
}
