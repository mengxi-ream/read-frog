import type { LanguageTag } from "@read-frog/definitions"
import type { PointerEvent, ReactNode } from "react"
import type { ReadAloudSelection } from "@/components/read-aloud-language/use-read-aloud-selection"
import type { SpeechLanguage } from "@/hooks/use-text-to-speech"
import type { ReadAloudLanguage } from "@/utils/read-aloud/language"
import { LAYOUT_ATTRIBUTES } from "@read-frog/layout-engine/contract"
import { LAYOUT_SPEAK_DEFAULT_MAX_CHARS } from "@read-frog/layout-engine/dom"
import { useEffect, useRef, useState } from "react"
import { MoreLanguagesCombobox } from "@/components/read-aloud-language/more-languages-combobox"
import {
  keepFocusOnPress,
  ReadAloudLanguageMenu,
} from "@/components/read-aloud-language/read-aloud-language-menu"
import { Popover, PopoverContent } from "@/components/ui/base-ui/popover"
import { useSelectionPopoverOverlayProps } from "@/components/ui/selection-popover"
import { i18n } from "@/utils/i18n"
import { resolveTriggerLanguage, triggerReadsPick } from "./use-extension-speak-adapter"

const OPEN_DELAY_MS = 400
const CLOSE_DELAY_MS = 200
const SPEAK_TRIGGER_SELECTOR = `[${LAYOUT_ATTRIBUTES.speak}]`

interface SpeakTrigger {
  element: Element
  text: string
  /** The language the layout names for the trigger, if any. */
  lang: string | undefined
  /** What Auto reads the trigger's text in. */
  resolveAuto: () => Promise<ReadAloudLanguage>
}

function normalizeSpeakText(value: string) {
  return value.replace(/\s+/g, " ").trim()
}

function truncateSpeakText(text: string, maxChars: number) {
  if (text.length <= maxChars) return text
  // Not between the two halves of a surrogate pair.
  const last = text.charCodeAt(maxChars - 1)
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? maxChars - 1 : maxChars)
}

// The text and language the layout reads for a trigger, as the layout engine
// works them out (dom/speak.ts).
function readSpeakTrigger(element: Element) {
  const text =
    normalizeSpeakText(element.getAttribute(LAYOUT_ATTRIBUTES.speak) ?? "") ||
    normalizeSpeakText(element.textContent ?? "")
  const lang =
    element.getAttribute(LAYOUT_ATTRIBUTES.speakLang)?.trim() ||
    element.closest("[lang]")?.getAttribute("lang")?.trim() ||
    undefined
  return { text: truncateSpeakText(text, LAYOUT_SPEAK_DEFAULT_MAX_CHARS), lang }
}

// The trigger under the pointer, in the layout's shadow root.
function findSpeakTrigger(event: PointerEvent): Element | null {
  for (const node of event.nativeEvent.composedPath()) {
    if (node === event.currentTarget) return null
    if (node instanceof Element && node.matches(SPEAK_TRIGGER_SELECTOR)) {
      // Not while the answer streams, nor with nothing to read.
      return node.getAttribute("aria-disabled") === "true" ? null : node
    }
  }
  return null
}

interface CardSpeakLanguageMenuProps {
  /** Off where there is no selection to read in the language of (the options preview). */
  enabled: boolean
  selection: ReadAloudSelection
  targetCode: LanguageTag
  read: (text: string, language: SpeechLanguage) => void
  children: ReactNode
}

// "Read aloud in" for the speakers of an AI action's card. The speakers are
// the layout's, in its shadow root, so the menu opens from here when one is
// hovered, at the speaker. A press still reads, or stops what plays.
export function CardSpeakLanguageMenu({
  enabled,
  selection,
  targetCode,
  read,
  children,
}: CardSpeakLanguageMenuProps) {
  const overlay = useSelectionPopoverOverlayProps()
  const [hovered, setHovered] = useState<SpeakTrigger | null>(null)
  const [more, setMore] = useState<SpeakTrigger | null>(null)
  // The trigger under the pointer, if any.
  const overRef = useRef<Element | null>(null)
  const openTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(
    () => () => {
      clearTimeout(openTimerRef.current)
      clearTimeout(closeTimerRef.current)
    },
    [],
  )

  const close = () => {
    clearTimeout(openTimerRef.current)
    clearTimeout(closeTimerRef.current)
    setHovered(null)
  }

  const leave = () => {
    clearTimeout(openTimerRef.current)
    clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => setHovered(null), CLOSE_DELAY_MS)
  }

  // Watches moves rather than pointerover: moving from one element to another
  // inside the layout's shadow root sends no pointerover out of it.
  const handlePointerMove = (event: PointerEvent) => {
    // Not over the full list of languages, which opens where the menu was.
    if (!enabled || more || event.pointerType === "touch") return
    const element = findSpeakTrigger(event)
    if (element === overRef.current) return
    overRef.current = element
    if (!element) {
      leave()
      return
    }
    clearTimeout(closeTimerRef.current)
    if (element === hovered?.element) return
    clearTimeout(openTimerRef.current)
    openTimerRef.current = setTimeout(() => {
      const { text, lang } = readSpeakTrigger(element)
      if (!text) return
      setHovered({
        element,
        text,
        lang,
        resolveAuto: () =>
          resolveTriggerLanguage(
            text,
            lang,
            selection.source.text,
            selection.resolveAuto,
            targetCode,
          ),
      })
    }, OPEN_DELAY_MS)
  }

  // The pick is checked only where pressing the trigger reads it: not on text
  // that goes to the answer's language, nor where the layout names another one.
  const pickedFor = ({ text, lang }: SpeakTrigger) =>
    selection.picked &&
    triggerReadsPick(text, lang, selection.source.text, selection.picked, targetCode)
      ? selection.picked
      : null

  const readIn = (trigger: SpeakTrigger, language: LanguageTag | null) => {
    selection.pick(language)
    read(trigger.text, language ? { language, source: "picked" } : trigger.resolveAuto)
  }

  return (
    <>
      {/* Not `contents`: a parent's `space-y-*` puts its gap on this element, which needs a box. */}
      <div
        onPointerMove={handlePointerMove}
        onPointerLeave={() => {
          overRef.current = null
          leave()
        }}
      >
        {children}
      </div>
      <Popover
        open={hovered !== null}
        onOpenChange={(open) => {
          if (!open) close()
        }}
      >
        <PopoverContent
          anchor={hovered?.element}
          container={overlay.container}
          positionerClassName={overlay.positionerClassName}
          side="bottom"
          align="start"
          className="w-56 touch-scale-125 gap-0 p-1"
          aria-label={i18n.t("speak.readAloudIn")}
          // Opened by hovering: focus stays where it is.
          initialFocus={false}
          finalFocus={false}
          onPointerEnter={() => clearTimeout(closeTimerRef.current)}
          onPointerLeave={leave}
          onMouseDown={keepFocusOnPress}
        >
          {hovered && (
            <ReadAloudLanguageMenu
              text={hovered.text}
              resolveAuto={hovered.resolveAuto}
              picked={pickedFor(hovered)}
              origin={selection.source.origin}
              onPick={(language) => {
                close()
                readIn(hovered, language)
              }}
              onMore={() => {
                setMore(hovered)
                close()
              }}
            />
          )}
        </PopoverContent>
      </Popover>
      {more && (
        <MoreLanguagesCombobox
          anchor={more.element}
          container={overlay.container}
          positionerClassName={overlay.positionerClassName}
          resolveAuto={more.resolveAuto}
          picked={pickedFor(more)}
          onPick={(language) => readIn(more, language)}
          onClose={() => setMore(null)}
        />
      )}
    </>
  )
}
