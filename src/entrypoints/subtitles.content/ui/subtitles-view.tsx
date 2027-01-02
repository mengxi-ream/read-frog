import type { MouseEvent } from "react"
import { IconGripHorizontal } from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { Activity, useEffect } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { SUBTITLES_BOX_CLASS, SUBTITLES_VIEW_CLASS } from "@/utils/constants/subtitles"
import { getContainingShadowRoot } from "@/utils/host/dom/node"
import { cn } from "@/utils/styles/utils"
import { displaySubtitleAtom } from "../atoms"
import { subtitlesPointerAtom } from "../learning/atoms"
import { MainSubtitle, TranslationSubtitle } from "./subtitle-lines"
import { useSubtitlesUI } from "./subtitles-ui-context"
import { tapPlayerUnder } from "./tap-player-under"
import { useVerticalDrag } from "./use-vertical-drag"

interface SubtitlesViewProps {
  showContent: boolean
}

function SubtitlesContent() {
  const subtitle = useAtomValue(displaySubtitleAtom)
  const { style } = useAtomValue(configFieldsAtomMap.videoSubtitles)
  const { displayMode, translationPosition, container } = style
  const setPointer = useSetAtom(subtitlesPointerAtom)
  const { phonePlayer } = useSubtitlesUI()

  // A box removed under the pointer never sees it leave.
  useEffect(() => () => setPointer(null), [setPointer])

  const translationAbove = translationPosition === "above"
  const showMain = displayMode !== "translationOnly"
  const isDuplicateTranslation = !!subtitle?.translation && subtitle.translation === subtitle.text
  // Bilingual: keep translation row for pending indicator when original is shown without translation.
  const showTranslation =
    displayMode !== "originalOnly" && !(displayMode === "bilingual" && isDuplicateTranslation)

  const containerStyle = {
    backgroundColor: `rgba(0, 0, 0, ${container.backgroundOpacity / 100})`,
  }

  // Anywhere a tap has nothing of its own to do: look a word up, or show a blurred translation.
  const passTapToPlayer = ({ target, currentTarget, nativeEvent }: MouseEvent<HTMLElement>) => {
    const ownTaps = `[data-slot="subtitle-word"]${style.blurTranslation ? ", .subtitles-translation" : ""}`
    const host = getContainingShadowRoot(currentTarget)?.host
    if (host && !(target as Element).closest(ownTaps)) tapPlayerUnder(host, nativeEvent)
  }

  return (
    <div
      className={`${SUBTITLES_VIEW_CLASS} pointer-events-none flex w-full flex-col items-center justify-end pb-3`}
    >
      <div
        className={cn(
          SUBTITLES_BOX_CLASS,
          "pointer-events-auto mx-auto flex w-fit max-w-[90%] cursor-text flex-col gap-2 rounded px-2 py-1.5 text-center text-white",
          // A finger that holds it drags it, instead of selecting a word, and two taps are the
          // player's to seek on, not the browser's to zoom.
          phonePlayer ? "touch-manipulation select-none" : "select-text",
        )}
        style={containerStyle}
        onPointerEnter={(event) => setPointer(event.pointerType)}
        onPointerLeave={() => setPointer(null)}
        // A tap on `select-none` leaves the page's selection, and with one no word is looked up.
        onClickCapture={phonePlayer && (() => window.getSelection()?.removeAllRanges())}
        onClick={phonePlayer && passTapToPlayer}
      >
        <Activity mode={showMain ? "visible" : "hidden"}>
          <MainSubtitle className={translationAbove ? "order-2" : "order-1"} />
        </Activity>

        <Activity mode={showTranslation ? "visible" : "hidden"}>
          <TranslationSubtitle className={translationAbove ? "order-1" : "order-2"} />
        </Activity>
      </div>
    </div>
  )
}

export function SubtitlesView({ showContent }: SubtitlesViewProps) {
  const { refs, windowStyle, positionStyle, isDragging } = useVerticalDrag()
  const { phonePlayer } = useSubtitlesUI()

  return (
    <div
      // oxlint-disable-next-line react/refs -- the ref object is handed to the ref prop; nothing reads .current here
      ref={refs.window}
      style={{
        width: windowStyle.width,
        height: windowStyle.height,
        fontSize: windowStyle.fontSize,
        position: "absolute",
        top: 0,
        left: 0,
        pointerEvents: "none",
        overflow: "hidden",
      }}
    >
      <div
        // oxlint-disable-next-line react/refs -- the ref object is handed to the ref prop; nothing reads .current here
        ref={refs.container}
        className={cn(
          "group absolute right-0 left-0 flex w-full flex-col items-center",
          phonePlayer
            ? cn(
                "transition-[top,bottom,scale] duration-200",
                isDragging && "scale-105 transition-[scale]",
              )
            : !isDragging && "transition-[top,bottom] duration-200",
          !showContent && "invisible",
        )}
        style={positionStyle}
      >
        {/* Found by hovering. A finger holds the subtitles instead, and would tap this unseen. */}
        <div className={phonePlayer ? "hidden" : "pointer-events-auto"}>
          <div
            // oxlint-disable-next-line react/refs -- the ref object is handed to the ref prop; nothing reads .current here
            ref={refs.handle}
            className="mb-0.5 cursor-grab touch-none rounded bg-black/75 px-2 py-1 opacity-0 transition-opacity duration-200 group-hover:opacity-100 active:cursor-grabbing active:opacity-100"
          >
            <IconGripHorizontal className="size-4 text-white" />
          </div>
        </div>

        <SubtitlesContent />
      </div>
    </div>
  )
}
