import type { LanguageTag } from "@read-frog/definitions"
import type { SurfaceByFeature } from "@/types/analytics"
import type { ReadAloudSource } from "@/utils/read-aloud/language"
import { IconLoader2, IconPlayerStopFilled, IconVolume } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { use, useCallback, useMemo, useRef, useState } from "react"
import { MoreLanguagesCombobox } from "@/components/read-aloud-language/more-languages-combobox"
import {
  keepFocusOnPress,
  ReadAloudLanguageMenu,
} from "@/components/read-aloud-language/read-aloud-language-menu"
import {
  ReadAloudSourceContext,
  useReadAloudSelection,
} from "@/components/read-aloud-language/use-read-aloud-selection"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import { useTextToSpeech } from "@/hooks/use-text-to-speech"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { useSelectionPopoverOverlayProps } from "./index"
import { SelectionPopoverTooltip, useSelectionTooltipState } from "./selection-tooltip"

type Speech = ReturnType<typeof useTextToSpeech>

function SpeakIcon({ isFetching, isPlaying }: Pick<Speech, "isFetching" | "isPlaying">) {
  if (isFetching) return <IconLoader2 className="animate-spin" />
  if (isPlaying) return <IconPlayerStopFilled />
  return <IconVolume />
}

function getSpeechLabel({ isFetching, isPlaying }: Pick<Speech, "isFetching" | "isPlaying">) {
  if (isFetching) return i18n.t("speak.fetchingAudio")
  if (isPlaying) return i18n.t("action.playing")
  return i18n.t("action.speak")
}

type SpeakSurface = SurfaceByFeature["text_to_speech"]

// Pass `language` when the text's language is known, as for a translation.
// Without it the text is the popover's selection, read in the selection's
// language, and hovering the button offers "Read aloud in".
export function SpeakButton({
  text,
  language,
  surface = ANALYTICS_SURFACE.SELECTION_TOOLBAR,
}: {
  text: string | undefined
  language?: LanguageTag
  surface?: SpeakSurface
}) {
  return language ? (
    <KnownLanguageSpeakButton text={text} language={language} surface={surface} />
  ) : (
    <SelectionSpeakButton text={text} surface={surface} />
  )
}

function KnownLanguageSpeakButton({
  text,
  language,
  surface,
}: {
  text: string | undefined
  language: LanguageTag
  surface: SpeakSurface
}) {
  const {
    handlePress,
    onOpenChange: handleTooltipOpenChange,
    open: tooltipOpen,
  } = useSelectionTooltipState()
  const ttsConfig = useAtomValue(configFieldsAtomMap.tts)
  const speech = useTextToSpeech(surface)
  const { play, stop, isFetching, isPlaying } = speech

  const handleClick = useCallback(() => {
    if (isFetching || isPlaying) {
      handlePress()
      stop()
      return
    }
    if (!text) return
    handlePress()
    // The target language, never detected: detection can mistake European for
    // Brazilian Portuguese, and Cantonese for Mandarin.
    void play(text, ttsConfig, { language: { language, source: "context" } }).catch(() => {})
  }, [handlePress, isFetching, isPlaying, language, play, stop, text, ttsConfig])

  return (
    <SelectionPopoverTooltip
      content={getSpeechLabel(speech)}
      open={tooltipOpen}
      onOpenChange={handleTooltipOpenChange}
      render={
        <button
          type="button"
          className={cn(buttonVariants({ variant: "ghost-secondary", size: "icon-sm" }))}
          onClick={handleClick}
        />
      }
    >
      <SpeakIcon isFetching={isFetching} isPlaying={isPlaying} />
    </SelectionPopoverTooltip>
  )
}

function SelectionSpeakButton({
  text,
  surface,
}: {
  text: string | undefined
  surface: SpeakSurface
}) {
  const contextSource = use(ReadAloudSourceContext)
  // A popover that names no selection reads its text as text on the page:
  // in the page's language when its script can write it, else by detection.
  const source = useMemo<ReadAloudSource>(
    () => contextSource ?? { key: "", text: text ?? "", origin: {} },
    [contextSource, text],
  )
  const selection = useReadAloudSelection(source)
  const overlay = useSelectionPopoverOverlayProps()
  const ttsConfig = useAtomValue(configFieldsAtomMap.tts)
  const speech = useTextToSpeech(surface)
  const { play, stop, isFetching, isPlaying } = speech
  const [open, setOpen] = useState<"menu" | "more" | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  const read = (language: Parameters<typeof play>[2]) => {
    if (!text) return
    void play(text, ttsConfig, language).catch(() => {})
  }

  const readIn = (language: LanguageTag | null) => {
    selection.pick(language)
    read({ language: language ? { language, source: "picked" } : selection.resolveAuto })
  }

  return (
    <>
      <Popover
        open={open === "menu"}
        onOpenChange={(nextOpen) =>
          // While the full list is open, Base UI still tracks the pointer for
          // the menu the list replaced: it would close the list, or open the
          // menu over it.
          setOpen((current) => (current === "more" ? current : nextOpen ? "menu" : null))
        }
      >
        <PopoverTrigger
          ref={buttonRef}
          openOnHover
          delay={400}
          closeDelay={200}
          aria-label={getSpeechLabel(speech)}
          onClick={(event) => {
            // A press reads, or stops, as it always has: the menu is for hovering.
            event.preventBaseUIHandler()
            if (isFetching || isPlaying) {
              stop()
              return
            }
            read({ language: selection.resolve })
          }}
          render={
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost-secondary", size: "icon-sm" }))}
            />
          }
        >
          <SpeakIcon isFetching={isFetching} isPlaying={isPlaying} />
        </PopoverTrigger>
        <PopoverContent
          container={overlay.container}
          positionerClassName={overlay.positionerClassName}
          side="bottom"
          align="start"
          className="w-56 touch-scale-125 gap-0 p-1"
          aria-label={i18n.t("speak.readAloudIn")}
          onMouseDown={keepFocusOnPress}
        >
          <ReadAloudLanguageMenu
            text={selection.source.text}
            resolveAuto={selection.resolveAuto}
            picked={selection.picked}
            origin={selection.source.origin}
            onPick={(language) => {
              setOpen(null)
              readIn(language)
            }}
            onMore={() => setOpen("more")}
          />
        </PopoverContent>
      </Popover>
      {open === "more" && (
        <MoreLanguagesCombobox
          anchor={buttonRef}
          container={overlay.container}
          positionerClassName={overlay.positionerClassName}
          resolveAuto={selection.resolveAuto}
          picked={selection.picked}
          onPick={readIn}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
