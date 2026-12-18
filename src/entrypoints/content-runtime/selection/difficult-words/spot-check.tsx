import type { KeyboardEvent, MouseEvent } from "react"
import type { SpotCheckView } from "./session"
import type { SubscribeActivityElsewhere } from "@/hooks/use-user-settled"
import { IconX } from "@tabler/icons-react"
import { useEffect, useEffectEvent, useId } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/base-ui/card"
import { useUserSettled } from "@/hooks/use-user-settled"
import { NOTRANSLATE_CLASS } from "@/utils/constants/dom-labels"
import {
  SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE,
  UNASKED_CARD_Z_INDEX,
} from "@/utils/constants/selection-overlay-layers"
import { i18n } from "@/utils/i18n"
import { CLEAR_OF_IN_PAGE_PANEL, readInPagePanelLeft } from "@/utils/in-page-panel"
import { cn } from "@/utils/styles/utils"

// The top right corner, where the level picker shows too.
const CARD_EDGE = 16
const CARD_WIDTH = 320
/** How far down the card can reach: a sentence that wraps to four lines. */
const CARD_MAX_HEIGHT = 260
/** Room around the card the pointer must also stay out of. */
const POINTER_MARGIN = 24

/** Whether a pointer at (x, y) is where the card would show, or close to it. */
function isOverSpotCheck(x: number, y: number): boolean {
  return (
    x >= (readInPagePanelLeft() ?? window.innerWidth) - CARD_EDGE - CARD_WIDTH - POINTER_MARGIN &&
    y <= CARD_EDGE + CARD_MAX_HEIGHT + POINTER_MARGIN
  )
}

/**
 * Mounted while words wait to be asked about: calls `onSettled` once the
 * reader has settled on the page (`useUserSettled`). A card that came up
 * under the pointer could be answered by a press meant for the page.
 * `subscribeActivity` tells of reading in the book of the ebook reader,
 * frames of the page the window does not hear.
 */
export function SpotCheckStart({
  onSettled,
  subscribeActivity,
}: {
  onSettled: () => void
  subscribeActivity?: SubscribeActivityElsewhere
}) {
  const settled = useUserSettled(true, isOverSpotCheck, subscribeActivity)
  const start = useEffectEvent(onSettled)
  useEffect(() => {
    if (settled) start()
  }, [settled])
  return null
}

/**
 * Asks the reader whether they know a word the server picked: the word, the
 * sentence it is in, and the two answers, neither one made to look like the
 * right one. A page asks a few in a row, in this one card.
 */
export function SpotCheck({
  check,
  onAnswer,
  onDismiss,
}: {
  check: SpotCheckView
  onAnswer: (known: boolean) => void
  onDismiss: () => void
}) {
  const titleId = useId()
  const { word, number, total } = check
  const dismiss = useEffectEvent(onDismiss)

  // The card takes no focus, so a key pressed on the page never passes through
  // it: Esc is heard on the window, unless the page used it already, as a menu
  // closing on it does, or an input method took it.
  useEffect(() => {
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      dismiss()
    }
    window.addEventListener("keydown", handleWindowKeyDown)
    return () => window.removeEventListener("keydown", handleWindowKeyDown)
  }, [])

  // Nor does a mouse press on a button give it the focus, as Chrome would: the
  // same buttons answer the next question, which a Space or Enter meant for the
  // page would then answer. A reader who tabs to them still answers by key.
  function keepFocus(event: MouseEvent) {
    event.preventDefault()
  }

  // One pressed in the card goes no further: the page has no part in it.
  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation()
      onDismiss()
    }
  }

  return (
    <Card
      size="sm"
      role="dialog"
      aria-labelledby={titleId}
      className={cn(
        NOTRANSLATE_CLASS,
        "pointer-events-auto fixed top-4 right-4 w-[min(20rem,calc(100vw-2rem))] animate-in shadow-md duration-200 fade-in-0 slide-in-from-top-2 motion-reduce:animate-none print:hidden",
      )}
      // It came up on its own: a word card the reader opens draws over it.
      style={{ zIndex: UNASKED_CARD_Z_INDEX, marginRight: CLEAR_OF_IN_PAGE_PANEL }}
      onKeyDown={handleKeyDown}
      {...{ [SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE]: "" }}
    >
      <CardHeader>
        <CardTitle id={titleId}>{i18n.t("difficultWords.spotCheck.title")}</CardTitle>
        <CardAction className="-my-1 -mr-1 flex items-center gap-1.5">
          {total > 1 && (
            <span
              aria-label={i18n.t("difficultWords.spotCheck.progress", [
                String(number),
                String(total),
              ])}
              className="text-xs leading-none text-muted-foreground tabular-nums"
            >
              {number}/{total}
            </span>
          )}
          <Button
            variant="ghost-secondary"
            size="icon-sm"
            aria-label={i18n.t("difficultWords.spotCheck.dismiss")}
            title={i18n.t("difficultWords.spotCheck.dismiss")}
            onMouseDown={keepFocus}
            onClick={onDismiss}
          >
            <IconX />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent lang={word.lang} aria-live="polite">
        {/* Keyed by the question, so each word fades in as the one before it is answered. */}
        <div key={number} className="animate-in duration-150 fade-in-0 motion-reduce:animate-none">
          <p className="text-lg leading-snug font-semibold tracking-[-0.01em] wrap-anywhere">
            {word.word}
          </p>
          <p className="mt-1 wrap-anywhere text-muted-foreground">
            {word.before}
            <span className="font-medium text-foreground">{word.word}</span>
            {word.after}
          </p>
        </div>
      </CardContent>
      <CardContent className="grid grid-cols-2 gap-2">
        <Button variant="outline" onMouseDown={keepFocus} onClick={() => onAnswer(true)}>
          {i18n.t("difficultWords.spotCheck.known")}
        </Button>
        <Button variant="outline" onMouseDown={keepFocus} onClick={() => onAnswer(false)}>
          {i18n.t("difficultWords.spotCheck.unknown")}
        </Button>
      </CardContent>
      <CardContent>
        <p className="text-xs text-muted-foreground">{i18n.t("difficultWords.spotCheck.note")}</p>
      </CardContent>
    </Card>
  )
}
