import type { SubtitlesFrameOptions } from "@/entrypoints/subtitles.content/ui/use-vertical-drag"
import { useAtomValue } from "jotai"
import { SubtitlesFrame } from "@/entrypoints/subtitles.content/ui/subtitles-view"
import { useSubtitlesCustomCSS } from "@/entrypoints/subtitles.content/ui/use-subtitles-custom-css"
import { liveCaptionAtom } from "../atoms"
import { LiveCaptionBox } from "../ui/live-caption-box"
import { LiveCaptionControls } from "../ui/live-caption-controls"

const VIDEO_ASPECT_RATIO = 16 / 9

/**
 * Subtitles are sized by the height of the video. Here that is the window's, which in a
 * tall, narrow window is far more than a video filling it would have.
 */
const PAGE_FRAME: SubtitlesFrameOptions = {
  containerShrinkRatio: (container) => {
    const { width, height } = container.getBoundingClientRect()
    return height > 0 ? Math.min(1, width / VIDEO_ASPECT_RATIO / height) : 1
  },
}

/** The live caption box over the whole page, for pages with no player layer to hold it. */
export function PageLiveCaption() {
  const caption = useAtomValue(liveCaptionAtom)
  useSubtitlesCustomCSS()

  if (caption?.layer !== "page") return null

  return (
    <SubtitlesFrame
      showContent
      frame={PAGE_FRAME}
      renderControls={(handle) => <LiveCaptionControls handle={handle} />}
    >
      <div className="rf-live-caption-over-page pointer-events-none w-full">
        <LiveCaptionBox />
      </div>
    </SubtitlesFrame>
  )
}
