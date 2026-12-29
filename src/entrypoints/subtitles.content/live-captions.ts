import type { CaptionDisplayLine } from "@/utils/live-captions/caption-display"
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
  DEFAULT_TENTATIVE_THROTTLE,
} from "@/utils/live-captions/caption-pipeline"
import { onLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { createLogger } from "@/utils/logging/logger"
import {
  streamTranslateSubtitleLine,
  translateSubtitles,
} from "@/utils/subtitles/processor/translator"
import { liveCaptionAtom, liveCaptionDisplayAtom, subtitlesStore } from "./atoms"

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

/** The default for a real capture; dev replay overrides it to compare the modes. */
const DEFAULT_MODE: LiveCaptionsMode = "twoLayer"

/** Dev replay only: a two-layer behaviour to compare side by side. */
type TwoLayerVariant = "throttled" | "noThrottle" | "waitSentence"
/** Dev replay only: which saved stream to replay. */
type ReplayFixture = "sample" | "truetext" | "nopunct"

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

  // Dev-only: a structured record of every view and the translator traffic,
  // read over CDP to measure a replay under the real translator. Reset at the
  // start of each run. Never built into production.
  interface DevMetrics {
    views: { at: number; lines: CaptionView["lines"] }[]
    requests: number
    discards: number
    merges: number
    /** Adopted while still a prefix of the forming line, but a newer tail had arrived. */
    staleUsed: number
    /** Wall-clock duration of each translate() call, to tell cache hits from real round-trips. */
    durations: number[]
  }
  const emptyMetrics = (): DevMetrics => ({
    views: [],
    requests: 0,
    discards: 0,
    merges: 0,
    staleUsed: 0,
    durations: [],
  })
  const devMetrics: DevMetrics | null = import.meta.env.DEV ? emptyMetrics() : null
  if (devMetrics) {
    ;(globalThis as unknown as { __rfLiveCaptions?: DevMetrics }).__rfLiveCaptions = devMetrics
  }

  const translate: TranslateFn = async (text, options) => {
    if (devMetrics) devMetrics.requests++
    const startedAt = Date.now()
    const videoContext = { videoTitle: getSourceDocumentTitle(), subtitlesTextContent: "" }
    // Streaming is the shipped behaviour; a dev measuring run sets __rfStreamTranslation=false
    // to replay the pre-change one-shot path for a before/after latency comparison.
    const stream =
      !import.meta.env.DEV ||
      ((globalThis as unknown as { __rfStreamTranslation?: boolean }).__rfStreamTranslation ?? true)
    try {
      const translation = stream
        ? await streamTranslateSubtitleLine(text, videoContext, {
            onPartial: options?.onPartial,
            signal: options?.signal,
          })
        : ((await translateSubtitles([{ text, start: 0, end: 0 }], videoContext))[0]?.translation ??
          "")
      if (devMetrics) devMetrics.durations.push(Date.now() - startedAt)
      // Dev-only: real translations are cache hits (~10 ms). A measuring run sets
      // __rfTranslateDelayMs to force a round-trip, or salts the text for a cold request.
      const extraMs = (globalThis as unknown as { __rfTranslateDelayMs?: number })
        .__rfTranslateDelayMs
      if (extraMs) await new Promise((resolve) => setTimeout(resolve, extraMs))
      return translation ?? ""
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
      show(null, null)
      return
    }
    // The fixed-box overlay reads the structured lines; the flat fragment stays only to
    // gate visibility and carry the state the shared display atoms still need.
    const display = lines.map((line) => ({
      key: line.key,
      text: line.text,
      translation: line.translation,
    }))
    const settled = lines.filter((line) => !line.tentative)
    const tentativeLine = lines[lines.length - 1]?.tentative ? lines[lines.length - 1] : undefined
    show(
      {
        // Start is constant so the overlay treats the running caption as one cue.
        start: 0,
        end: Date.now(),
        text: lines.map((line) => line.text).join("\n"),
        translation: settled
          .map((line) => line.translation || i18n.t("subtitles.state.translating"))
          .join("\n"),
        tentativeTranslation: tentativeLine?.translation || undefined,
      },
      display,
    )
    holdTimer = setTimeout(() => show(null, null), FINAL_HOLD_MS)
  }

  const makeTwoLayer = (variant: TwoLayerVariant): CaptionPipeline =>
    createTwoLayerPipeline({
      translate,
      onView,
      stableAfter: STABLE_AFTER,
      maxCommitChars: MAX_COMMIT_CHARS,
      tentative: variant !== "waitSentence",
      throttle: variant === "noThrottle" ? undefined : DEFAULT_TENTATIVE_THROTTLE,
      // Dev-only: a measuring run sets __rfAdoptStaleTail=false to compare the pre-change rule.
      adoptStaleTail:
        (globalThis as unknown as { __rfAdoptStaleTail?: boolean }).__rfAdoptStaleTail ?? true,
      onTentativeOutcome: devMetrics
        ? (outcome) => {
            if (outcome === "discarded") devMetrics.discards++
            else if (outcome === "merged") devMetrics.merges++
            else if (outcome === "staleUsed") devMetrics.staleUsed++
          }
        : undefined,
    })

  const makePipeline = (mode: LiveCaptionsMode, variant: TwoLayerVariant): CaptionPipeline => {
    switch (mode) {
      case "twoLayer":
        return makeTwoLayer(variant)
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

  let pipeline = makePipeline(DEFAULT_MODE, "throttled")

  const handleEvent = (event: LiveCaptionsEvent) => {
    if (!document.getElementById(READ_FROG_SUBTITLES_UI_HOST_ID)) return
    if (event.kind === "listening") {
      pipeline.reset()
      if (devMetrics) Object.assign(devMetrics, emptyMetrics())
      clearTimeout(holdTimer)
      const listening = i18n.t("subtitles.state.listening")
      show({ start: 0, end: Date.now(), text: listening }, [
        { key: "listening", text: listening, translation: "" },
      ])
      return
    }
    if (event.kind === "ended") {
      pipeline.reset()
      clearTimeout(holdTimer)
      show(null, null)
      return
    }
    pipeline.handleEvent(event)
  }

  onLiveCaptionsMessage("liveCaptionsEvent", ({ data }) => handleEvent(data))

  // Dev only: replay a saved recognizer stream through the overlay, no capture,
  // in either mode so the three can be compared side by side. Triggered by the
  // popup, or by `globalThis.__rfSimulate(mode)` for a scripted measuring run.
  if (import.meta.env.DEV) {
    let cancelReplay: (() => void) | undefined
    const loadFixture = async (fixture: ReplayFixture) => {
      if (fixture === "truetext")
        return (await import("@/utils/live-captions/__fixtures__/live-news-truetext.fixture"))
          .LIVE_NEWS_TRUETEXT_REPLAY
      if (fixture === "nopunct")
        return (await import("@/utils/live-captions/__fixtures__/live-news-nopunct.fixture"))
          .LIVE_NEWS_NOPUNCT_REPLAY
      return (await import("@/utils/live-captions/__fixtures__/live-news-sample.fixture"))
        .LIVE_NEWS_SAMPLE_REPLAY
    }
    const startSimulate = async (
      mode: LiveCaptionsMode,
      variant: TwoLayerVariant = "throttled",
      fixture: ReplayFixture = "sample",
    ) => {
      cancelReplay?.()
      pipeline = makePipeline(mode, variant)
      const events = await loadFixture(fixture)
      const { replayLiveCaptions } = await import("@/utils/live-captions/replay")
      cancelReplay = replayLiveCaptions({ events, onEvent: handleEvent })
    }
    onLiveCaptionsMessage(
      "liveCaptionsSimulate",
      ({ data }) => void startSimulate(data.mode, data.variant, data.fixture),
    )
    ;(
      globalThis as unknown as {
        __rfSimulate?: (
          mode: LiveCaptionsMode,
          variant?: TwoLayerVariant,
          fixture?: ReplayFixture,
        ) => void
      }
    ).__rfSimulate = (mode, variant, fixture) => void startSimulate(mode, variant, fixture)
  }
}
