import type { LiveCaptionsEvent } from "@/utils/live-captions/protocol"
import type { CaptionSegment, SegmenterSnapshot } from "@/utils/live-captions/segmenter"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { READ_FROG_SUBTITLES_UI_HOST_ID } from "@/utils/constants/subtitles"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { i18n } from "@/utils/i18n"
import { createSegmenter } from "@/utils/live-captions/segmenter"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import { translateSubtitles } from "@/utils/subtitles/processor/translator"
import { liveCaptionAtom, subtitlesStore } from "./atoms"

const log = createLogger("subtitles.content/live-captions")

/** A forming line is cut here when the speaker runs on without end punctuation. */
const MAX_SEGMENT_CHARS = 80
/** At most this many lines on screen; older committed sentences scroll off the top. */
const MAX_VISIBLE_LINES = 2
/** How long the last caption stays once nothing follows it. */
const FINAL_HOLD_MS = 6_000

const EMPTY_SNAPSHOT: SegmenterSnapshot = { committed: [], pending: "", newlyCommitted: [] }

/**
 * Shows what the capture of this tab hears, in the frame that holds the
 * subtitles overlay. Partial results are split into sentences and each is
 * translated the moment it is committed, so a speaker who never pauses gets a
 * bounded, translated line instead of one that grows until a final arrives.
 */
export function setupLiveCaptions() {
  let segmenter = createSegmenter({ maxSegmentChars: MAX_SEGMENT_CHARS })
  let snapshot = EMPTY_SNAPSHOT
  const translations = new Map<number, string>()
  let holdTimer: ReturnType<typeof setTimeout> | undefined

  const show = (caption: SubtitlesFragment | null) => subtitlesStore.set(liveCaptionAtom, caption)

  const reset = () => {
    segmenter = createSegmenter({ maxSegmentChars: MAX_SEGMENT_CHARS })
    snapshot = EMPTY_SNAPSHOT
    translations.clear()
  }

  const render = () => {
    const pendingLine = snapshot.pending ? [{ id: -1, text: snapshot.pending }] : []
    const lines = [...snapshot.committed, ...pendingLine].slice(-MAX_VISIBLE_LINES)
    if (lines.length === 0) {
      show(null)
      return
    }
    show({
      // Start is constant so the overlay treats the running caption as one cue.
      start: 0,
      end: Date.now(),
      text: lines.map((line) => line.text).join("\n"),
      translation: lines
        .map((line) =>
          line.id === -1
            ? ""
            : (translations.get(line.id) ?? i18n.t("subtitles.state.translating")),
        )
        .join("\n"),
    })
  }

  const translateNewlyCommitted = async (segments: CaptionSegment[]) => {
    const translated = await translateSubtitles(
      segments.map((segment) => ({ text: segment.text, start: segment.id, end: segment.id })),
      { videoTitle: getSourceDocumentTitle(), subtitlesTextContent: "" },
    )
    translated.forEach((fragment, index) => {
      if (fragment.translation) translations.set(segments[index]!.id, fragment.translation)
    })
    render()
  }

  const handleEvent = (event: LiveCaptionsEvent) => {
    if (!document.getElementById(READ_FROG_SUBTITLES_UI_HOST_ID)) return
    clearTimeout(holdTimer)

    if (event.kind === "listening") {
      reset()
      show({ start: 0, end: Date.now(), text: i18n.t("subtitles.state.listening") })
      return
    }
    if (event.kind === "ended") {
      reset()
      show(null)
      return
    }

    snapshot = segmenter.push(event)
    render()
    if (snapshot.newlyCommitted.length > 0) {
      void translateNewlyCommitted(snapshot.newlyCommitted).catch((error: unknown) =>
        log.warn("translation failed", { error }),
      )
    }
    holdTimer = setTimeout(() => show(null), FINAL_HOLD_MS)
  }

  onMessage("liveCaptionsEvent", ({ data }) => handleEvent(data))

  // Dev only: replay a saved recognizer stream through the overlay, no capture.
  if (import.meta.env.DEV) {
    onMessage("liveCaptionsSimulate", async () => {
      const { SKY_NEWS_LIVE_REPLAY } =
        await import("@/utils/live-captions/__fixtures__/sky-news-live.fixture")
      const { replayLiveCaptions } = await import("@/utils/live-captions/replay")
      replayLiveCaptions({ events: SKY_NEWS_LIVE_REPLAY, onEvent: handleEvent })
    })
  }
}
