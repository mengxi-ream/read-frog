import type { ReactNode } from "react"
import type { SubtitlesFrameOptions } from "./use-vertical-drag"
import { IconGripHorizontal } from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { Activity, useEffect } from "react"
import { LiveCaptionBox } from "@/entrypoints/content-runtime/live-captions/ui/live-caption-box"
import { LiveCaptionControls } from "@/entrypoints/content-runtime/live-captions/ui/live-caption-controls"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { SUBTITLES_BOX_CLASS, SUBTITLES_VIEW_CLASS } from "@/utils/constants/subtitles"
import { cn } from "@/utils/styles/utils"
import { displaySubtitleAtom, playerShowsLiveCaptionAtom } from "../atoms"
import { subtitlesHoveredAtom } from "../learning/atoms"
import { MainSubtitle, TranslationSubtitle } from "./subtitle-lines"
import { useVerticalDrag } from "./use-vertical-drag"

interface SubtitlesViewProps {
  showContent: boolean
}

function SubtitlesContent() {
  const subtitle = useAtomValue(displaySubtitleAtom)
  const { style } = useAtomValue(configFieldsAtomMap.videoSubtitles)
  const { displayMode, translationPosition, container } = style
  const setHovered = useSetAtom(subtitlesHoveredAtom)

  // A box removed under the pointer never sees it leave.
  useEffect(() => () => setHovered(false), [setHovered])

  const translationAbove = translationPosition === "above"
  const showMain = displayMode !== "translationOnly"
  const isDuplicateTranslation = !!subtitle?.translation && subtitle.translation === subtitle.text
  // Bilingual: keep translation row for pending indicator when original is shown without translation.
  const showTranslation =
    displayMode !== "originalOnly" && !(displayMode === "bilingual" && isDuplicateTranslation)

  const containerStyle = {
    backgroundColor: `rgba(0, 0, 0, ${container.backgroundOpacity / 100})`,
  }

  return (
    <div
      className={`${SUBTITLES_VIEW_CLASS} pointer-events-none flex w-full flex-col items-center justify-end pb-3`}
    >
      <div
        className={`${SUBTITLES_BOX_CLASS} pointer-events-auto mx-auto flex w-fit max-w-[90%] cursor-text flex-col gap-2 rounded px-2 py-1.5 text-center text-white select-text`}
        style={containerStyle}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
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

interface SubtitlesFrameProps extends SubtitlesViewProps {
  frame?: SubtitlesFrameOptions
  /** Puts the handle among other controls, which then decide when it shows. */
  renderControls?: (handle: ReactNode) => ReactNode
  children: ReactNode
}

/** Places its children at the saved subtitle position, with the handle that drags them. */
export function SubtitlesFrame({
  showContent,
  frame,
  renderControls,
  children,
}: SubtitlesFrameProps) {
  const { refs, windowStyle, positionStyle, isDragging } = useVerticalDrag(frame)
  const handle = (
    <div
      // oxlint-disable-next-line react/refs -- the ref object is handed to the ref prop; nothing reads .current here
      ref={refs.handle}
      className={cn(
        "cursor-grab touch-none px-2 py-1 active:cursor-grabbing",
        !renderControls &&
          "mb-0.5 rounded bg-black/75 opacity-0 transition-opacity duration-200 group-hover:opacity-100 active:opacity-100",
      )}
    >
      <IconGripHorizontal className="size-4 text-white" />
    </div>
  )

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
          !isDragging && "transition-[top,bottom] duration-200",
          !showContent && "invisible",
        )}
        style={positionStyle}
      >
        {renderControls ? (
          renderControls(handle)
        ) : (
          <div className="pointer-events-auto">{handle}</div>
        )}

        {children}
      </div>
    </div>
  )
}

export function SubtitlesView({ showContent }: SubtitlesViewProps) {
  const isLiveCaption = useAtomValue(playerShowsLiveCaptionAtom)

  return (
    <SubtitlesFrame
      showContent={showContent}
      renderControls={
        isLiveCaption ? (handle) => <LiveCaptionControls handle={handle} /> : undefined
      }
    >
      {isLiveCaption ? <LiveCaptionBox /> : <SubtitlesContent />}
    </SubtitlesFrame>
  )
}
