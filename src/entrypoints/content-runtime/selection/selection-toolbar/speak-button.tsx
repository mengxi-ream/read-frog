import type { PopoverRoot } from "@base-ui/react/popover"
import type { LanguageTag } from "@read-frog/definitions"
import type { ReactNode } from "react"
import { IconChevronDown, IconLoader2, IconPlayerStopFilled, IconVolume } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { createContext, use, useCallback, useMemo, useRef, useState } from "react"
import { MoreLanguagesCombobox } from "@/components/read-aloud-language/more-languages-combobox"
import {
  keepFocusOnPress,
  ReadAloudLanguageMenu,
} from "@/components/read-aloud-language/read-aloud-language-menu"
import {
  readAloudPickAtom,
  resolveSelectionLanguage,
  useReadAloudSelection,
} from "@/components/read-aloud-language/use-read-aloud-selection"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import { toastManager } from "@/components/ui/base-ui/toast"
import {
  SelectionToolbarTooltip,
  useSelectionTooltipState,
} from "@/components/ui/selection-popover/selection-tooltip"
import { useFeatureOn } from "@/hooks/use-feature-on"
import { useTextToSpeech } from "@/hooks/use-text-to-speech"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getSpeakShortcut } from "@/utils/constants/selection"
import { SELECTION_CONTENT_OVERLAY_LAYERS } from "@/utils/constants/selection-overlay-layers"
import { i18n } from "@/utils/i18n"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { findRecordedSelection, getSelectionReadAloudSource, selectionSessionAtom } from "./atoms"
import { DropEvent } from "./close-button"
import { ShortcutTooltipLabel } from "./shortcut-hint"
import { useSelectionShortcuts } from "./use-selection-shortcuts"

// Reads the selection aloud from the toolbar, or from its key.
function useSelectionSpeechController() {
  const selectionSession = useAtomValue(selectionSessionAtom)
  const ttsConfig = useAtomValue(configFieldsAtomMap.tts)
  const { speak } = useAtomValue(configFieldsAtomMap.selectionToolbar).features
  const pickState = useAtomValue(readAloudPickAtom)
  const enableLLM = useAtomValue(configFieldsAtomMap.languageDetection).mode === "llm"
  const speakOn = useFeatureOn("selectionToolbar.speak")
  const { play, stop, isFetching, isPlaying } = useTextToSpeech(ANALYTICS_SURFACE.SELECTION_TOOLBAR)
  const isBusy = isFetching || isPlaying
  const source = useMemo(() => getSelectionReadAloudSource(selectionSession), [selectionSession])
  const selection = useReadAloudSelection(source)

  // The key toggles like the button, but with nothing to read it lets the
  // page have the keystroke rather than complain.
  useSelectionShortcuts({ speak: speakOn ? getSpeakShortcut(speak) : undefined }, (_, session) => {
    if (isBusy) {
      stop()
      return true
    }
    const text = session?.selectionSnapshot.text
    if (!session || !text) {
      return false
    }
    // The key reads the page's live selection, a new session each time, or the
    // recorded one when there is none. While it is the toolbar's selection, it
    // reads in that one's language, picked or not; a selection the toolbar
    // never recorded is read in its own.
    const sessionSource = getSelectionReadAloudSource(
      findRecordedSelection(selectionSession, text) ?? session,
    )
    const picked = pickState?.key === sessionSource.key ? pickState.language : null
    void play(text, ttsConfig, {
      surface: ANALYTICS_SURFACE.SHORTCUT,
      language: () => resolveSelectionLanguage(sessionSource, picked, enableLLM),
    }).catch(() => {})
    return true
  })

  // Starts reading, or stops the reading in progress. False when nothing is
  // selected to read.
  const toggle = useCallback((): boolean => {
    if (isBusy) {
      stop()
      return true
    }

    if (!selection.source.text) {
      toastManager.add({ type: "error", title: i18n.t("speak.noTextSelected") })
      return false
    }

    void play(selection.source.text, ttsConfig, { language: selection.resolve }).catch(() => {})
    return true
  }, [isBusy, play, selection, stop, ttsConfig])

  // A language picked in the menu is the selection's from now on, and reads it at once.
  const readIn = useCallback(
    (language: LanguageTag | null) => {
      selection.pick(language)
      if (!selection.source.text) return
      void play(selection.source.text, ttsConfig, {
        language: language ? { language, source: "picked" } : selection.resolveAuto,
      }).catch(() => {})
    },
    [play, selection, ttsConfig],
  )

  const label = isFetching
    ? i18n.t("speak.fetchingAudio")
    : isPlaying
      ? i18n.t("action.playing")
      : i18n.t("action.speak")

  return { isFetching, isPlaying, label, toggle, selection, readIn }
}

type SelectionSpeech = ReturnType<typeof useSelectionSpeechController>

const SelectionSpeechContext = createContext<SelectionSpeech | null>(null)

// One reader for the whole toolbar: its speak button, the speak row of its
// "more" menu and the speak key show, and stop, the same playback, which
// outlives the button being unpinned and the toolbar being hidden.
export function SelectionSpeechProvider({ children }: { children: ReactNode }) {
  const speech = useSelectionSpeechController()
  return <SelectionSpeechContext value={speech}>{children}</SelectionSpeechContext>
}

export function useSelectionSpeech(): SelectionSpeech {
  const speech = use(SelectionSpeechContext)
  if (!speech) {
    throw new Error("Selection speech must be used within SelectionSpeechProvider.")
  }
  return speech
}

// The speaker reads; the narrow chevron beside it opens "Read aloud in".
export function SpeakButton() {
  const { isFetching, isPlaying, label: tooltipText, toggle } = useSelectionSpeech()
  const { speak } = useAtomValue(configFieldsAtomMap.selectionToolbar).features
  const {
    handlePress,
    onOpenChange: handleTooltipOpenChange,
    open: tooltipOpen,
  } = useSelectionTooltipState()

  const handleClick = useCallback(() => {
    if (toggle()) {
      handlePress()
    }
  }, [handlePress, toggle])

  return (
    // One button to the eye: it lights up as a whole, also while the menu is
    // open, and the chevron's strip a shade more under the pointer. The
    // speaker keeps a button's left padding and the strip is narrow, so the
    // pair is only a little wider than one button.
    <div className="flex h-7 items-center hover:bg-muted has-[[data-popup-open]]:bg-muted">
      <SelectionToolbarTooltip
        content={<ShortcutTooltipLabel label={tooltipText} shortcut={getSpeakShortcut(speak)} />}
        open={tooltipOpen}
        onOpenChange={handleTooltipOpenChange}
        render={
          <button
            type="button"
            className="flex h-7 cursor-pointer items-center justify-center pr-0.5 pl-2"
            onClick={handleClick}
            aria-label={tooltipText}
          />
        }
      >
        {isFetching ? (
          <IconLoader2 className="size-4.5 animate-spin" />
        ) : isPlaying ? (
          <IconPlayerStopFilled className="size-4.5" />
        ) : (
          <IconVolume className="size-4.5" />
        )}
      </SelectionToolbarTooltip>
      <ReadAloudLanguageButton />
    </div>
  )
}

function ReadAloudLanguageButton() {
  const { selection, readIn } = useSelectionSpeech()
  const shadowWrapper = use(ShadowWrapperContext)
  const [open, setOpen] = useState<"menu" | "more" | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverActionsRef = useRef<PopoverRoot.Actions | null>(null)
  // Whether hovering opened the menu that is up. A press after that, within
  // half a second, takes it over.
  const [openedByHover, setOpenedByHover] = useState(false)
  const label = i18n.t("speak.readAloudIn")

  const changeOpen = (next: "menu" | "more" | null) => {
    setOpen(next)
    // Keeps the toolbar up while either is open, like its "more" menu:
    // Firefox clears the page's selection when the menu takes focus.
    window.dispatchEvent(new CustomEvent(DropEvent, { detail: { open: next !== null } }))
  }

  return (
    <>
      <Popover
        open={open === "menu"}
        actionsRef={popoverActionsRef}
        onOpenChange={(nextOpen, { reason }) => {
          // While the full list is open, Base UI still tracks the pointer for
          // the menu the list replaced: it would close the list, or open the
          // menu over it.
          if (open === "more") return
          if (nextOpen) setOpenedByHover(reason === "trigger-hover")
          changeOpen(nextOpen ? "menu" : null)
        }}
      >
        <PopoverTrigger
          ref={triggerRef}
          // The chevron only opens the menu, so resting on it is enough. A press
          // opens it too; once a hover-opened menu has been up for half a
          // second, a press closes it, as on the ⋮ menu.
          openOnHover
          delay={100}
          closeDelay={200}
          aria-label={label}
          render={
            <button
              type="button"
              className="flex h-7 w-3 cursor-pointer items-center justify-center text-muted-foreground/70 hover:bg-foreground/4 hover:text-muted-foreground data-popup-open:bg-foreground/4 data-popup-open:text-muted-foreground touch:w-6"
            />
          }
        >
          <IconChevronDown className="size-2.5" />
        </PopoverTrigger>
        <PopoverContent
          container={shadowWrapper ?? document.body}
          side="bottom"
          align="start"
          positionerClassName={SELECTION_CONTENT_OVERLAY_LAYERS.selectionOverlay}
          className="w-56 touch-scale-125 gap-0 p-1"
          aria-label={label}
          onMouseDown={keepFocusOnPress}
          // A menu hovering opened never took focus, so closing it (Escape, a
          // pick) must not hand any to the chevron: the next Space or Enter would
          // press it. A boolean, not a function: Base UI takes a function for an
          // explicit return target and skips its check that focus moved elsewhere.
          finalFocus={!openedByHover}
        >
          <ReadAloudLanguageMenu
            text={selection.source.text}
            resolveAuto={selection.resolveAuto}
            picked={selection.picked}
            origin={selection.source.origin}
            // Closed through Base UI, not only by the `open` prop: a menu a press
            // opened, closed by the prop alone, leaves Base UI believing it is
            // still press-opened, and resting on the chevron would never open it
            // again. The close reaches `onOpenChange`, which updates `open`.
            onPick={(language) => {
              popoverActionsRef.current?.close()
              readIn(language)
            }}
            onMore={() => {
              // Closed first, so the list wins over the menu's own close.
              popoverActionsRef.current?.close()
              changeOpen("more")
            }}
          />
        </PopoverContent>
      </Popover>
      {open === "more" && (
        <MoreLanguagesCombobox
          anchor={triggerRef}
          container={shadowWrapper ?? document.body}
          positionerClassName={SELECTION_CONTENT_OVERLAY_LAYERS.selectionOverlay}
          resolveAuto={selection.resolveAuto}
          picked={selection.picked}
          onPick={readIn}
          onClose={() => changeOpen(null)}
        />
      )}
    </>
  )
}
