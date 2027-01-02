import type { SubtitlesFrameOptions } from "@/entrypoints/subtitles.content/ui/use-vertical-drag"
import { useAtomValue } from "jotai"
import { SubtitlesFrame } from "@/entrypoints/subtitles.content/ui/subtitles-view"
import { useSubtitlesCustomCSS } from "@/entrypoints/subtitles.content/ui/use-subtitles-custom-css"
import { liveCaptionAtom } from "../atoms"
import { LiveCaptionBox } from "../ui/live-caption-box"
import { LiveCaptionControls } from "../ui/live-caption-controls"
import { getPageFontRatio, isOverVideoAtom } from "./page-frame"

/** Subtitles are sized by the height of their frame; a window's says little about them. */
const sizedFor = (isOverVideo: boolean): SubtitlesFrameOptions => ({
  containerShrinkRatio: (layer) => getPageFontRatio(layer.getBoundingClientRect(), isOverVideo),
})
const VIDEO_FRAME = sizedFor(true)
const WINDOW_FRAME = sizedFor(false)

/** The live caption box over the whole page, for pages with no player layer to hold it. */
export function PageLiveCaption() {
  const caption = useAtomValue(liveCaptionAtom)
  const isOverVideo = useAtomValue(isOverVideoAtom)
  useSubtitlesCustomCSS()

  if (caption?.layer !== "page") return null

  return (
    <SubtitlesFrame
      // A frame measures itself again only when its size changes, and a video can fill the window.
      key={String(isOverVideo)}
      showContent
      frame={isOverVideo ? VIDEO_FRAME : WINDOW_FRAME}
      renderControls={(handle) => <LiveCaptionControls handle={handle} />}
    >
      <LiveCaptionBox />
    </SubtitlesFrame>
  )
}
