import type { LiveCaption, LiveCaptionEnd, LiveCaptionStatus } from "./atoms"
import type { CaptionLine, TranslateCaption } from "@/utils/live-captions/caption-pipeline"
import type {
  LiveCaptionsEvent,
  LiveCaptionsLanguage,
  LiveCaptionsMicrophone,
  LiveCaptionsNotice,
} from "@/utils/live-captions/protocol"
import { subtitlesPositionAtom, subtitlesStore } from "@/entrypoints/subtitles.content/atoms"
import { configAtom } from "@/utils/atoms/config"
import { getLocalConfig } from "@/utils/config/storage"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { i18n } from "@/utils/i18n"
import { createCaptionPipeline } from "@/utils/live-captions/caption-pipeline"
import {
  createSpokenWords,
  createWordQueue,
  READER_SPEAKER,
} from "@/utils/live-captions/caption-words"
import { createFloor } from "@/utils/live-captions/floor"
import { getNoticeAction } from "@/utils/live-captions/notice-action"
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
/** Long enough to read why captions stopped and reach for the button. */
export const NOTICE_HOLD_MS = 15_000

/**
 * Whether the newest sentence that is done with has no translation, though the pipeline tried
 * twice, and nothing said since has one either.
 */
function isTranslationFailing(lines: CaptionLine[]): boolean {
  return lines.findLast((line) => line.translation || !line.translating)?.translation === ""
}

export interface LiveCaptionsSession {
  handleEvent: (event: LiveCaptionsEvent) => void
  /** Says why captions stopped or did not start, where they would be. */
  showNotice: (notice: LiveCaptionsNotice) => void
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
  let language: LiveCaptionsLanguage | undefined
  let running = false
  let status: LiveCaptionStatus | undefined
  let ended: LiveCaptionEnd | undefined
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  /** The server translates, so the words come in `words` and nothing goes to the pipeline. */
  let isTranslated = false
  let microphone: LiveCaptionsMicrophone | undefined

  // The layer is chosen again on every caption: a player can come, go or hide meanwhile.
  const render = () => {
    if (!running && !ended) {
      subtitlesStore.set(liveCaptionAtom, null)
      return
    }
    const layer = isPlayerLayerVisible() ? "player" : "page"
    if (layer === "page") mountPageLayer()
    const notice = failing ? i18n.t("subtitles.state.translationFailing") : undefined
    subtitlesStore.set(liveCaptionAtom, {
      lines,
      words: isTranslated
        ? { original: original.words(), translation: translation.words() }
        : undefined,
      layer,
      status,
      notice,
      end: ended,
      language,
      microphone,
    })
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

  const showWords = () => {
    clearTimeout(holdTimer)
    render()
    holdTimer = setTimeout(() => {
      clearWords()
      render()
    }, FINAL_HOLD_MS)
  }
  const original = createWordQueue(showWords)
  const translation = createWordQueue(showWords)
  let spoken = createSpokenWords(original)
  let spokenByReader = createSpokenWords(original, true)
  const originalFloor = createFloor<Extract<LiveCaptionsEvent, { kind: "partial" | "final" }>>(
    (event) => (event.source ? spokenByReader : spoken).handleEvent(event),
  )
  const translationFloor = createFloor<Extract<LiveCaptionsEvent, { kind: "translation" }>>(
    ({ text, speaker, source }) => translation.append(text, source ? READER_SPEAKER : speaker),
  )
  const clearWords = () => {
    original.clear()
    translation.clear()
  }

  const reset = () => {
    pipeline.reset()
    originalFloor.clear()
    translationFloor.clear()
    spoken = createSpokenWords(original)
    spokenByReader = createSpokenWords(original, true)
    clearWords()
    isTranslated = false
    microphone = undefined
    firstUnseen = 0
  }
  const begin = (next: LiveCaptionStatus) => {
    reset()
    language = undefined
    clearTimeout(noticeTimer)
    ended = undefined
    running = true
    status = next
    show([])
  }
  const end = () => {
    reset()
    clearTimeout(noticeTimer)
    ended = undefined
    running = false
    status = undefined
    show([])
    unmountPageLayer()
  }

  const showNotice = (notice: LiveCaptionsNotice) => {
    // A start refused on the tab that is running leaves it running.
    if (running) return
    clearTimeout(noticeTimer)
    const shown: LiveCaptionEnd = {
      message: i18n.t(`liveCaptions.notice.${notice}`),
      action: null,
      dismiss: end,
    }
    ended = shown
    render()
    noticeTimer = setTimeout(end, NOTICE_HOLD_MS)
    void getNoticeAction(notice)
      .then((action) => {
        if (ended !== shown || !action) return
        ended = { ...shown, action }
        render()
      })
      .catch((error: unknown) => log.warn("no action for a notice", { error }))
  }

  document.addEventListener("fullscreenchange", render)

  return {
    handleEvent(event) {
      switch (event.kind) {
        case "connecting":
          begin("connecting")
          return
        case "listening":
          if (!event.resumed) {
            begin("listening")
            isTranslated = event.translates ?? false
            render()
            return
          }
          // What was still to be translated is lost, so the next words do not go on from it.
          translation.separate()
          translation.separate(true)
          // The server may have come back without its translator, or with one.
          isTranslated = event.translates ?? false
          status = undefined
          render()
          return
        case "reconnecting":
          status = "reconnecting"
          render()
          return
        case "ended":
          end()
          return
        case "translation":
          // Also for a page that missed the start.
          isTranslated = true
          translationFloor.hear(event)
          return
        case "microphone":
          microphone = event.state
          render()
          return
        default:
          // Words also mean a page that missed the start, as after the extension updates.
          running = true
          if (status === "connecting" || status === "listening") status = undefined
          if (event.text && event.language && !event.source) language = event.language
          if (isTranslated) originalFloor.hear(event)
          else if (!event.source) pipeline.handleEvent(event)
      }
    },
    showNotice,
    destroy() {
      document.removeEventListener("fullscreenchange", render)
      stopFollowingConfig()
      end()
    },
  }
}
