import type { CaptionDisplayLine } from "@/utils/live-captions/caption-display"
import type { CaptionView } from "@/utils/live-captions/caption-pipeline"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { READ_FROG_SUBTITLES_UI_HOST_ID } from "@/utils/constants/subtitles"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { i18n } from "@/utils/i18n"
import { createCaptionPipeline } from "@/utils/live-captions/caption-pipeline"
import { onLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { translateCaption } from "@/utils/live-captions/translate-caption"
import { createLogger } from "@/utils/logging/logger"
import { liveCaptionAtom, liveCaptionDisplayAtom, subtitlesStore } from "./atoms"

const log = createLogger("subtitles.content/live-captions")

/** At most this many lines on screen; older committed sentences scroll off the top. */
const MAX_VISIBLE_LINES = 2
/** How long the last caption stays once nothing follows it. */
const FINAL_HOLD_MS = 6_000

/**
 * Shows what the capture of this tab hears, in the frame that holds the
 * subtitles overlay. A pipeline turns the recognizer stream into lines and asks
 * the translator; this module only renders those lines into the live caption
 * cue and frames them with the listening and ended states.
 */
export function setupLiveCaptions() {
  let holdTimer: ReturnType<typeof setTimeout> | undefined

  const show = (caption: SubtitlesFragment | null, display: CaptionDisplayLine[] | null) => {
    subtitlesStore.set(liveCaptionAtom, caption)
    subtitlesStore.set(liveCaptionDisplayAtom, display)
  }

  const onView = (view: CaptionView) => {
    if (!document.getElementById(READ_FROG_SUBTITLES_UI_HOST_ID)) return
    clearTimeout(holdTimer)
    const lines = view.lines.slice(-MAX_VISIBLE_LINES)
    if (lines.length === 0) {
      show(null, null)
      return
    }
    // The fixed-box overlay reads the structured lines; the flat fragment stays only to
    // gate visibility and carry the state the shared display atoms still need.
    const settled = lines.filter((line) => !line.tentative)
    show(
      {
        // Start is constant so the overlay treats the running caption as one cue.
        start: 0,
        end: Date.now(),
        text: lines.map((line) => line.text).join("\n"),
        translation: settled
          .map((line) => line.translation || i18n.t("subtitles.state.translating"))
          .join("\n"),
        tentativeTranslation: lines.find((line) => line.tentative)?.translation || undefined,
      },
      lines.map(({ key, text, translation }) => ({ key, text, translation })),
    )
    holdTimer = setTimeout(() => show(null, null), FINAL_HOLD_MS)
  }

  const pipeline = createCaptionPipeline({
    onView,
    translate: async (text, options) => {
      try {
        // TODO(live-captions): the language chosen for this session, once its start message has it.
        const source = { pageTitle: getSourceDocumentTitle(), language: "en" as const }
        return await translateCaption(text, source, options)
      } catch (error) {
        if (!options.signal.aborted) log.warn("translation failed", { error })
        throw error
      }
    },
  })

  onLiveCaptionsMessage("liveCaptionsEvent", ({ data: event }) => {
    if (!document.getElementById(READ_FROG_SUBTITLES_UI_HOST_ID)) return
    if (event.kind === "partial" || event.kind === "final") {
      pipeline.handleEvent(event)
      return
    }
    pipeline.reset()
    clearTimeout(holdTimer)
    if (event.kind === "ended") {
      show(null, null)
      return
    }
    const listening = i18n.t("subtitles.state.listening")
    show({ start: 0, end: Date.now(), text: listening }, [
      { key: "listening", text: listening, translation: "" },
    ])
  })
}
