import type { ImageText } from "@read-frog/api-contract"
import type { PictureController, PicturePassages } from "../controller"
import { useEffect, useMemo, useRef, useState } from "react"
import { Popover, PopoverContent } from "@/components/ui/base-ui/popover"
import { dismissSelectionPopover } from "@/components/ui/selection-popover"
import { i18n } from "@/utils/i18n"
import {
  markPagePanelOpen,
  PANELS_IN_PLACE_OF_PICTURE_LIST,
  watchPagePanelsOpening,
} from "@/utils/page-panels"
import { isFocusOurs } from "@/utils/shadow-root"
import { cn } from "@/utils/styles/utils"
import { SELECTABLE_ATTRIBUTE } from "../../manga/overlay"
import { useSurface } from "./use-surface"

/** Hidden while what they are beside is: it has no place then, and they would go to the corner. */
const POSITIONER_CLASS = "z-2147483647 data-anchor-hidden:invisible"

/** On the button that opens the list. */
export const LIST_BUTTON_ATTRIBUTE = "data-list-button"

/** What is shown, or was last: it is still drawn while it fades out. */
function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value)
  if (value !== null && value !== last) setLast(value)
  return value ?? last
}

/** Where an element is, or was last: it may be gone before what is beside it has faded out. */
function placeOf(element: Element) {
  let last = new DOMRect()
  return {
    contextElement: element,
    getBoundingClientRect: () => {
      if (element.isConnected) last = element.getBoundingClientRect()
      return last
    },
  }
}

/** Beside the passage the reader clicked: its original, and what it was translated to. */
export function PassageCard({
  card,
  onClose,
}: {
  card: PicturePassages | null
  onClose: () => void
}) {
  const shown = useLast(card)
  const surface = useSurface()
  const text = shown?.picked
  const mark = shown?.mark
  const anchor = useMemo(() => mark && placeOf(mark), [mark])
  return (
    <Popover
      open={card !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <PopoverContent
        anchor={anchor}
        container={surface}
        positionerClassName={POSITIONER_CLASS}
        align="start"
        sideOffset={8}
        className="notranslate w-max max-w-72 gap-0.5 px-3 py-2 wrap-anywhere"
        initialFocus={false}
        finalFocus={() => isFocusOurs(surface)}
        {...{ [SELECTABLE_ATTRIBUTE]: "" }}
      >
        <span dir="auto" className="text-[13px] leading-5">
          {text?.source}
        </span>
        <span dir={shown?.dir} className="text-[13px] leading-5 text-muted-foreground">
          {text?.text}
        </span>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Every passage of a picture, on a computer, at the button in the picture's bar. It isn't drawn from
 * there: the bar cancels presses in it, and takes the focus as its own.
 */
export function PassageList({
  list,
  onClose,
}: {
  list: PicturePassages | null
  onClose: () => void
}) {
  const shown = useLast(list)
  const surface = useSurface()
  return (
    <Popover
      open={list !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <PopoverContent
        anchor={() => {
          const button = shown?.slot.querySelector(`[${LIST_BUTTON_ATTRIBUTE}]`)
          return button ? placeOf(button) : null
        }}
        container={surface}
        positionerClassName={POSITIONER_CLASS}
        align="start"
        sideOffset={6}
        className="notranslate max-h-90 w-64 gap-0 overflow-y-auto overscroll-contain p-1 wrap-anywhere"
        initialFocus={false}
        finalFocus={() => isFocusOurs(surface)}
        {...{ [SELECTABLE_ATTRIBUTE]: "" }}
      >
        {shown?.texts.map((text) => (
          <div key={text.id} className="flex flex-col gap-0.5 rounded-md px-2 py-1.5">
            <span dir={shown.dir} className="text-[13px] leading-5">
              {text.text}
            </span>
            <span dir="auto" className="text-xs leading-4 text-muted-foreground">
              {text.source}
            </span>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  )
}

/**
 * How far down a finger drags the handle to close the sheet. A shorter move ends in a click, which
 * closes it: closed on that finger's `pointerup` already, the click would go to the page behind.
 */
const DRAG_PX = 24

/**
 * Every passage of a picture, along the bottom of a phone. The picture above stays in use: a tap
 * on a passage there brings its row here, and a tap on a row frames its passage there.
 */
export function PassageSheet({
  controller,
  list,
}: {
  controller: PictureController
  list: PicturePassages
}) {
  const rows = useRef<HTMLDivElement>(null)
  const pressedAt = useRef(0)
  const picked = list.picked?.id
  useEffect(() => {
    rows.current?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest" })
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the picked row is a re-run trigger, not a value the effect reads
  }, [picked])
  const { closeList } = controller
  // The later one stays. A pinned window does too, under the list, for when that is closed.
  useEffect(() => {
    dismissSelectionPopover()
    const markClosed = markPagePanelOpen("pictureList")
    const stopWatching = watchPagePanelsOpening(PANELS_IN_PLACE_OF_PICTURE_LIST, closeList)
    return () => {
      stopWatching()
      markClosed()
    }
  }, [closeList])
  return (
    <div className="notranslate pointer-events-auto fixed inset-x-0 bottom-0 z-2147483647 flex max-h-[45vh] flex-col rounded-t-xl border-t bg-popover pb-4 text-popover-foreground shadow-[0_-8px_24px_rgb(0_0_0/12%)]">
      <button
        type="button"
        aria-label={i18n.t("imageTranslation.closeList")}
        className="flex h-9 w-full shrink-0 touch-none items-center justify-center outline-none"
        onPointerDown={(event) => {
          pressedAt.current = event.clientY
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerUp={(event) => {
          if (event.clientY > pressedAt.current + DRAG_PX) closeList()
        }}
        onClick={closeList}
      >
        <span aria-hidden className="block h-1.5 w-25 rounded-full bg-muted" />
      </button>
      <div
        ref={rows}
        className="flex min-h-0 flex-col overflow-y-auto overscroll-contain px-2 wrap-anywhere"
        {...{ [SELECTABLE_ATTRIBUTE]: "" }}
      >
        {list.texts.map((text) => (
          <PassageRow
            key={text.id}
            text={text}
            dir={list.dir}
            isPicked={text.id === picked}
            onPick={() => controller.pickRow(text)}
          />
        ))}
      </div>
    </div>
  )
}

function PassageRow({
  text,
  dir,
  isPicked,
  onPick,
}: {
  text: ImageText
  dir: PicturePassages["dir"]
  isPicked: boolean
  onPick: () => void
}) {
  return (
    <button
      type="button"
      aria-current={isPicked}
      className={cn(
        "flex shrink-0 flex-col gap-0.5 rounded-md px-3 py-2 text-start outline-none focus-visible:bg-muted",
        // A phone's touch area for buttons would lie over the text, which can be held to select it.
        "after:content-none",
        isPicked && "bg-muted",
      )}
      onClick={onPick}
    >
      <span dir={dir} className="text-[15px] leading-6">
        {text.text}
      </span>
      <span dir="auto" className="text-[13px] leading-5 text-muted-foreground">
        {text.source}
      </span>
    </button>
  )
}
