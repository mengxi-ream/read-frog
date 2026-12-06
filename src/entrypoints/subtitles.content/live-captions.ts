import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { READ_FROG_SUBTITLES_UI_HOST_ID } from "@/utils/constants/subtitles"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import { translateSubtitles } from "@/utils/subtitles/processor/translator"
import { liveCaptionAtom, subtitlesStore } from "./atoms"

const log = createLogger("subtitles.content/live-captions")

/** How long a finished sentence stays once nothing follows it. */
const FINAL_HOLD_MS = 6_000

/**
 * Shows what the capture of this tab hears, in the frame that holds the
 * subtitles overlay. A sentence grows as partial results, is translated once
 * final, and goes when the next one starts or the hold runs out.
 */
export function setupLiveCaptions() {
  // When the sentence on screen was first heard; it is the caption's identity.
  let sentenceStart: number | null = null
  let holdTimer: ReturnType<typeof setTimeout> | undefined

  const show = (caption: SubtitlesFragment | null) => subtitlesStore.set(liveCaptionAtom, caption)

  const translate = async (caption: SubtitlesFragment) => {
    const finalAt = Date.now()
    const [translated] = await translateSubtitles([caption], {
      videoTitle: getSourceDocumentTitle(),
      subtitlesTextContent: "",
    })
    log.debug("translated", { ms: Date.now() - finalAt })
    // A newer sentence may have taken the overlay while this one was translated.
    if (translated && subtitlesStore.get(liveCaptionAtom)?.start === caption.start) {
      show(translated)
    }
  }

  onMessage("liveCaptionsEvent", ({ data }) => {
    if (!document.getElementById(READ_FROG_SUBTITLES_UI_HOST_ID)) return
    clearTimeout(holdTimer)

    if (data.kind === "ended") {
      sentenceStart = null
      show(null)
      return
    }

    const now = Date.now()
    sentenceStart ??= now
    const caption = { text: data.text, start: sentenceStart, end: now }
    show(caption)
    if (data.kind === "partial") return

    sentenceStart = null
    holdTimer = setTimeout(() => show(null), FINAL_HOLD_MS)
    void translate(caption).catch((error: unknown) => log.warn("translation failed", { error }))
  })
}
