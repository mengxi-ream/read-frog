import type {
  CaptionPipeline,
  CaptionView,
  TranslateFn,
} from "@/utils/live-captions/caption-pipeline"
import type { LiveCaptionsEvent, LiveCaptionsMode } from "@/utils/live-captions/protocol"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { READ_FROG_SUBTITLES_UI_HOST_ID } from "@/utils/constants/subtitles"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { i18n } from "@/utils/i18n"
import {
  createAzureBuiltinPipeline,
  createCommitThenTranslatePipeline,
  createTwoLayerPipeline,
} from "@/utils/live-captions/caption-pipeline"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import { translateSubtitles } from "@/utils/subtitles/processor/translator"
import { liveCaptionAtom, subtitlesStore } from "./atoms"

const log = createLogger("subtitles.content/live-captions")

/** A forming line is cut here when the speaker runs on without end punctuation. */
const MAX_SEGMENT_CHARS = 80
/** Two lines' worth: how long the stable tail may grow before it is force-committed. */
const MAX_COMMIT_CHARS = 160
/** How many partials in a row must agree on a word before it can be committed. */
const STABLE_AFTER = 2
/** At most this many lines on screen; older committed sentences scroll off the top. */
const MAX_VISIBLE_LINES = 2
/** How long the last caption stays once nothing follows it. */
const FINAL_HOLD_MS = 6_000
/**
 * Marks the still-forming line's translation, which can still change — the
 * minimal way to set it apart without touching the shared subtitle overlay. A
 * proper dimmed style would need an overlay change; see the spike report.
 */
const TENTATIVE_PREFIX = "… "

/** The default for a real capture; dev replay overrides it to compare the two. */
const DEFAULT_MODE: LiveCaptionsMode = "twoLayer"

/**
 * Shows what the capture of this tab hears, in the frame that holds the
 * subtitles overlay. A pipeline turns the recognizer stream into lines and asks
 * the translator; this module only renders those lines into the live caption
 * cue and frames them with the listening and ended states.
 */
export function setupLiveCaptions() {
  let holdTimer: ReturnType<typeof setTimeout> | undefined

  const show = (caption: SubtitlesFragment | null) => subtitlesStore.set(liveCaptionAtom, caption)

  // Dev-only: a structured record of every view and the translator traffic,
  // read over CDP to measure a replay under the real translator. Reset at the
  // start of each run. Never built into production.
  interface DevMetrics {
    views: { at: number; lines: CaptionView["lines"] }[]
    requests: number
    discards: number
  }
  const devMetrics: DevMetrics | null = import.meta.env.DEV
    ? { views: [], requests: 0, discards: 0 }
    : null
  if (devMetrics) {
    ;(globalThis as unknown as { __rfLiveCaptions?: DevMetrics }).__rfLiveCaptions = devMetrics
  }

  const translate: TranslateFn = async (text) => {
    if (devMetrics) devMetrics.requests++
    try {
      const [fragment] = await translateSubtitles([{ text, start: 0, end: 0 }], {
        videoTitle: getSourceDocumentTitle(),
        subtitlesTextContent: "",
      })
      return fragment?.translation ?? ""
    } catch (error) {
      log.warn("translation failed", { error })
      return ""
    }
  }

  const onView = (view: CaptionView) => {
    if (!document.getElementById(READ_FROG_SUBTITLES_UI_HOST_ID)) return
    if (devMetrics) devMetrics.views.push({ at: Date.now(), lines: view.lines })
    clearTimeout(holdTimer)
    const lines = view.lines.slice(-MAX_VISIBLE_LINES)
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
        .map((line) => {
          if (line.tentative)
            return line.translation ? `${TENTATIVE_PREFIX}${line.translation}` : ""
          return line.translation || i18n.t("subtitles.state.translating")
        })
        .join("\n"),
    })
    holdTimer = setTimeout(() => show(null), FINAL_HOLD_MS)
  }

  const makePipeline = (mode: LiveCaptionsMode): CaptionPipeline => {
    switch (mode) {
      case "twoLayer":
        return createTwoLayerPipeline({
          translate,
          onView,
          stableAfter: STABLE_AFTER,
          maxCommitChars: MAX_COMMIT_CHARS,
          onTentativeResolved: devMetrics
            ? (used) => {
                if (!used) devMetrics.discards++
              }
            : undefined,
        })
      case "azureBuiltin":
        return createAzureBuiltinPipeline({ onView })
      default:
        return createCommitThenTranslatePipeline({
          translate,
          onView,
          maxSegmentChars: MAX_SEGMENT_CHARS,
        })
    }
  }

  let pipeline = makePipeline(DEFAULT_MODE)

  const handleEvent = (event: LiveCaptionsEvent) => {
    if (!document.getElementById(READ_FROG_SUBTITLES_UI_HOST_ID)) return
    if (event.kind === "listening") {
      pipeline.reset()
      if (devMetrics) {
        devMetrics.views = []
        devMetrics.requests = 0
        devMetrics.discards = 0
      }
      clearTimeout(holdTimer)
      show({ start: 0, end: Date.now(), text: i18n.t("subtitles.state.listening") })
      return
    }
    if (event.kind === "ended") {
      pipeline.reset()
      clearTimeout(holdTimer)
      show(null)
      return
    }
    pipeline.handleEvent(event)
  }

  onMessage("liveCaptionsEvent", ({ data }) => handleEvent(data))

  // Dev only: replay a saved recognizer stream through the overlay, no capture,
  // in either mode so the three can be compared side by side. Triggered by the
  // popup, or by `globalThis.__rfSimulate(mode)` for a scripted measuring run.
  if (import.meta.env.DEV) {
    let cancelReplay: (() => void) | undefined
    const startSimulate = async (mode: LiveCaptionsMode) => {
      cancelReplay?.()
      pipeline = makePipeline(mode)
      const { LIVE_NEWS_SAMPLE_REPLAY } =
        await import("@/utils/live-captions/__fixtures__/live-news-sample.fixture")
      const { replayLiveCaptions } = await import("@/utils/live-captions/replay")
      cancelReplay = replayLiveCaptions({ events: LIVE_NEWS_SAMPLE_REPLAY, onEvent: handleEvent })
    }
    onMessage("liveCaptionsSimulate", ({ data }) => void startSimulate(data.mode))
    ;(globalThis as unknown as { __rfSimulate?: (mode: LiveCaptionsMode) => void }).__rfSimulate = (
      mode,
    ) => void startSimulate(mode)
  }
}
