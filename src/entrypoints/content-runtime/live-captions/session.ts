import type { LiveCaption } from "./atoms"
import type { CaptionLine, TranslateCaption } from "@/utils/live-captions/caption-pipeline"
import type { LiveCaptionsEvent, LiveCaptionsLanguage } from "@/utils/live-captions/protocol"
import { subtitlesPositionAtom, subtitlesStore } from "@/entrypoints/subtitles.content/atoms"
import { configAtom } from "@/utils/atoms/config"
import { getLocalConfig } from "@/utils/config/storage"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { i18n } from "@/utils/i18n"
import { createCaptionPipeline } from "@/utils/live-captions/caption-pipeline"
import { translateCaption } from "@/utils/live-captions/translate-caption"
import { createLogger } from "@/utils/logging/logger"
import { liveCaptionAtom } from "./atoms"
import { mountPageLayer, unmountPageLayer } from "./page-layer/mount-page-layer"
import { isPlayerLayerVisible } from "./player-layer"

const log = createLogger("content-runtime/live-captions")

/** The sentence being spoken, and the one before it while its translation is on its way. */
const MAX_VISIBLE_LINES = 2
/** How long the last caption stays once nothing follows it. */
const FINAL_HOLD_MS = 6_000

/**
 * Whether the newest sentence that is done with has no translation, though the pipeline tried
 * twice, and nothing said since has one either.
 */
function isTranslationFailing(lines: CaptionLine[]): boolean {
  return lines.findLast((line) => line.translation || !line.translating)?.translation === ""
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

  // A setting changed while captions run counts from the next word, even with no box mounted.
  const stopFollowingConfig = subtitlesStore.sub(configAtom, () => {})

  let holdTimer: ReturnType<typeof setTimeout> | undefined
  let lines: LiveCaption["lines"] = []
  let failing = false
  let firstUnseen = 0
  let language: LiveCaptionsLanguage = "en"

  // The layer is chosen again on every caption: a player can come, go or hide meanwhile.
  const render = () => {
    if (lines.length === 0) {
      subtitlesStore.set(liveCaptionAtom, null)
      return
    }
    const layer = isPlayerLayerVisible() ? "player" : "page"
    if (layer === "page") mountPageLayer()
    const notice = failing ? i18n.t("subtitles.state.translationFailing") : undefined
    subtitlesStore.set(liveCaptionAtom, { lines, layer, notice })
  }
  const show = (next: LiveCaption["lines"], nextFailing = false) => {
    clearTimeout(holdTimer)
    lines = next
    failing = nextFailing
    render()
  }

  const translate: TranslateCaption = async (text, options) => {
    try {
      const source = { pageTitle: getSourceDocumentTitle(), language }
      return await translateCaption(text, source, options)
    } catch (error) {
      if (!options.signal.aborted) log.warn("translation failed", { error })
      // The pipeline tries a finished sentence again, and asks less often meanwhile.
      throw error
    }
  }

  const pipeline = createCaptionPipeline({
    translate,
    isProvisional: () => subtitlesStore.get(configAtom).liveCaptions.translateWhileSpeaking,
    onView: ({ lines: all }) => {
      show(
        all
          .slice(firstUnseen)
          .slice(-MAX_VISIBLE_LINES)
          .map(({ key, text, translation }) => ({ key, text, translation })),
        isTranslationFailing(all),
      )
      holdTimer = setTimeout(() => {
        // What has been read does not come back beside the next sentence.
        const unfinished = all.findIndex((line) => line.tentative || line.translating)
        firstUnseen = unfinished < 0 ? all.length : unfinished
        show([])
      }, FINAL_HOLD_MS)
    },
  })

  const reset = () => {
    pipeline.reset()
    firstUnseen = 0
  }
  const end = () => {
    reset()
    show([])
    unmountPageLayer()
  }

  document.addEventListener("fullscreenchange", render)

  return {
    handleEvent(event) {
      switch (event.kind) {
        case "listening":
          reset()
          language = event.language
          show([{ key: "listening", text: i18n.t("subtitles.state.listening"), translation: "" }])
          return
        case "ended":
          end()
          return
        default:
          pipeline.handleEvent(event)
      }
    },
    destroy() {
      document.removeEventListener("fullscreenchange", render)
      stopFollowingConfig()
      end()
    },
  }
}
