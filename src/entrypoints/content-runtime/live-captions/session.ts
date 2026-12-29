import type { LiveCaption } from "./atoms"
import type {
  CaptionPipeline,
  CaptionView,
  TranslateFn,
} from "@/utils/live-captions/caption-pipeline"
import type { LiveCaptionsEvent } from "@/utils/live-captions/protocol"
import { subtitlesPositionAtom, subtitlesStore } from "@/entrypoints/subtitles.content/atoms"
import { configAtom } from "@/utils/atoms/config"
import { getLocalConfig } from "@/utils/config/storage"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { i18n } from "@/utils/i18n"
import {
  createTwoLayerPipeline,
  DEFAULT_TENTATIVE_THROTTLE,
} from "@/utils/live-captions/caption-pipeline"
import { createLogger } from "@/utils/logging/logger"
import { streamTranslateSubtitleLine } from "@/utils/subtitles/processor/translator"
import { liveCaptionAtom } from "./atoms"
import { mountPageLayer, unmountPageLayer } from "./page-layer/mount-page-layer"
import { isPlayerLayerVisible } from "./player-layer"

const log = createLogger("content-runtime/live-captions")

/** Two lines' worth: how long the stable tail may grow before it is force-committed. */
const MAX_COMMIT_CHARS = 160
/** How many partials in a row must agree on a word before it can be committed. */
const STABLE_AFTER = 2
/** The sentence being spoken, and the one before it while its translation is on its way. */
const MAX_VISIBLE_LINES = 2
/** How long the last caption stays once nothing follows it. */
const FINAL_HOLD_MS = 6_000

const translate: TranslateFn = async (text, options) => {
  const videoContext = { videoTitle: getSourceDocumentTitle(), subtitlesTextContent: "" }
  try {
    return (await streamTranslateSubtitleLine(text, videoContext, options)) ?? ""
  } catch (error) {
    if (!options?.signal?.aborted) log.warn("translation failed", { error })
    return ""
  }
}

export interface LiveCaptionsSession {
  handleEvent: (event: LiveCaptionsEvent) => void
  destroy: () => void
}

/**
 * Turns what the capture of this tab reports into the caption on screen. It knows nothing of
 * how the sound is captured or recognized, only the events. The caption shows in the video
 * subtitles layer of the page's player where there is one to see, otherwise in a layer over
 * the page.
 */
export async function createLiveCaptionsSession(): Promise<LiveCaptionsSession> {
  // Before the first paint, so it does not start in the default style and place.
  const config = await getLocalConfig()
  if (config) {
    subtitlesStore.set(configAtom, config)
    subtitlesStore.set(subtitlesPositionAtom, { ...config.videoSubtitles.position })
  }

  let pipeline: CaptionPipeline | null = null
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  let lines: LiveCaption["lines"] = []

  // The layer is chosen again on every caption: a player can come, go or hide meanwhile.
  const render = () => {
    if (lines.length === 0) {
      subtitlesStore.set(liveCaptionAtom, null)
      return
    }
    const layer = isPlayerLayerVisible() ? "player" : "page"
    if (layer === "page") mountPageLayer()
    subtitlesStore.set(liveCaptionAtom, { lines, layer })
  }
  const show = (next: LiveCaption["lines"]) => {
    clearTimeout(holdTimer)
    lines = next
    render()
  }

  const stopPipeline = () => {
    pipeline?.reset()
    pipeline = null
  }
  // One per capture: a translation still on its way when a capture ends must not show up in
  // the next one, whose sentences are numbered from the start again.
  const startPipeline = () => {
    stopPipeline()
    const started = createTwoLayerPipeline({
      translate,
      onView: (view: CaptionView) => {
        if (pipeline !== started) return
        show(
          view.lines
            .slice(-MAX_VISIBLE_LINES)
            .map(({ key, text, translation }) => ({ key, text, translation })),
        )
        holdTimer = setTimeout(show, FINAL_HOLD_MS, [])
      },
      stableAfter: STABLE_AFTER,
      maxCommitChars: MAX_COMMIT_CHARS,
      throttle: DEFAULT_TENTATIVE_THROTTLE,
    })
    pipeline = started
    return started
  }

  const end = () => {
    stopPipeline()
    show([])
    unmountPageLayer()
  }

  document.addEventListener("fullscreenchange", render)

  return {
    handleEvent(event) {
      switch (event.kind) {
        case "listening":
          startPipeline()
          show([{ key: "listening", text: i18n.t("subtitles.state.listening"), translation: "" }])
          return
        case "ended":
          end()
          return
        default:
          ;(pipeline ?? startPipeline()).handleEvent(event)
      }
    },
    destroy() {
      document.removeEventListener("fullscreenchange", render)
      end()
    },
  }
}
