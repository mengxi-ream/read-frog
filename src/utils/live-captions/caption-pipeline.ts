import type { CaptionSegment, RecognizerEvent } from "./segmenter"
import { createSegmenter } from "./segmenter"
import { createTwoLayerSegmenter } from "./word-segmenter"

/**
 * Turns a recognizer stream into caption lines, with the translation calls
 * injected so the same logic runs under the real translator in the content
 * script and under a fake one in tests. Two strategies share this shape:
 *   - commit-then-translate: a sentence is translated only once it is final-cut,
 *     and the forming tail shows with no translation (the original behaviour);
 *   - two-layer: the forming tail is translated as a tentative line that
 *     refreshes with each partial, and committed sentences lock their text and
 *     translation for good.
 * Neither knows about chrome, jotai or i18n; the caller renders the view.
 */

export interface TranslateOptions {
  /**
   * Called with the cumulative translation as it streams in, for incremental
   * display. A translator that returns in one shot never calls it; the pipeline
   * shows a partial under the same prefix rule as the final result, but a partial
   * is an intermediate view of the one in-flight request, not a request of its own,
   * so it never changes the request/outcome accounting.
   */
  onPartial?: (partial: string) => void
  /** Aborted when this request's source is superseded and can no longer be shown. */
  signal?: AbortSignal
}

export type TranslateFn = (text: string, options?: TranslateOptions) => Promise<string>

export interface CaptionLine {
  /**
   * Stable per-sentence identity, so the overlay keeps a sentence's block as it
   * grows and crosses from forming to committed: `c<id>` for a committed segment,
   * `f<committed count>` for the one forming line (which changes only when a commit
   * starts the next forming sentence).
   */
  key: string
  text: string
  translation: string
  /**
   * The source span `translation` actually covers. On a committed line it is the
   * whole `text`; on a two-layer tentative line it is only the stable tail that
   * was sent to the translator, not the newer forming words still waiting — so a
   * latency metric must count this, not `text`. Absent when there is no translation.
   */
  translatedText?: string
  /** A still-forming line whose translation may still change; the caller styles it apart. */
  tentative?: boolean
}

export interface CaptionView {
  lines: CaptionLine[]
}

export interface CaptionPipeline {
  handleEvent: (event: RecognizerEvent) => void
  reset: () => void
}

interface PipelineDeps {
  translate: TranslateFn
  onView: (view: CaptionView) => void
}

/** Original behaviour: translate each sentence once it commits; forming tail untranslated. */
export function createCommitThenTranslatePipeline({
  translate,
  onView,
  maxSegmentChars,
}: PipelineDeps & { maxSegmentChars: number }): CaptionPipeline {
  let segmenter = createSegmenter({ maxSegmentChars })
  let committed: CaptionSegment[] = []
  let pending = ""
  const translations = new Map<number, string>()

  const emit = () => {
    const lines: CaptionLine[] = committed.map((segment) => {
      const translation = translations.get(segment.id) ?? ""
      return {
        key: `c${segment.id}`,
        text: segment.text,
        translation,
        translatedText: translation ? segment.text : undefined,
      }
    })
    if (pending)
      lines.push({ key: `f${committed.length}`, text: pending, translation: "", tentative: true })
    onView({ lines })
  }

  const translateCommitted = (segments: CaptionSegment[]) => {
    for (const segment of segments) {
      void translate(segment.text)
        .then((translation) => {
          translations.set(segment.id, translation)
          emit()
        })
        .catch(() => {})
    }
  }

  return {
    reset() {
      segmenter = createSegmenter({ maxSegmentChars })
      committed = []
      pending = ""
      translations.clear()
    },
    handleEvent(event) {
      const snapshot = segmenter.push(event)
      committed = snapshot.committed
      pending = snapshot.pending
      emit()
      if (snapshot.newlyCommitted.length > 0) translateCommitted(snapshot.newlyCommitted)
    },
  }
}

/**
 * Azure built-in: the recognizer already translates, so show its translation
 * untouched — the forming partial as a tentative line, committed when the
 * recognizer finalizes. No local translator and no segmentation, so a run-on
 * speaker grows one unbounded line whose whole translation is rewritten on every
 * partial; kept only to compare that against the two in-house pipelines.
 */
export function createAzureBuiltinPipeline({
  onView,
}: {
  onView: (view: CaptionView) => void
}): CaptionPipeline {
  let committed: CaptionLine[] = []
  let forming: CaptionLine | null = null

  const emit = () => {
    const lines = [...committed]
    if (forming) lines.push({ ...forming, tentative: true })
    onView({ lines })
  }

  return {
    reset() {
      committed = []
      forming = null
    },
    handleEvent(event) {
      const translation = event.translation ?? ""
      // The recognizer translates the whole shown text, so the covered span is all of it.
      if (event.kind === "final") {
        committed = [
          ...committed,
          {
            key: `c${committed.length}`,
            text: event.text,
            translation,
            translatedText: translation ? event.text : undefined,
          },
        ]
        forming = null
      } else {
        forming = {
          key: `f${committed.length}`,
          text: event.text,
          translation,
          translatedText: translation ? event.text : undefined,
        }
      }
      emit()
    },
  }
}

/** A clock the pipeline can schedule on, injected so tests drive time deterministically. */
export interface Clock {
  now: () => number
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * Trailing throttle for the tentative tail: how often it may be re-translated and
 * how long a tail must be before it is worth translating. Modelled on what the
 * open-source live-caption translators do (petercunha's 700 ms `PARTIAL_TRANSLATE_MS`,
 * WhisperLiveKit's `max(0.5 s, 1.2× last call)`), so a burst of partials collapses
 * into one request instead of one per update.
 */
export interface TentativeThrottle {
  /** Floor between two tentative requests for the same forming line. */
  minIntervalMs: number
  /** Also wait this multiple of the last request's duration, to back off a slow translator. */
  durationFactor: number
  /** Skip a stable tail shorter than this many words. */
  minTailWords: number
  /** Skip a stable tail shorter than this many characters. */
  minTailChars: number
}

export const DEFAULT_TENTATIVE_THROTTLE: TentativeThrottle = {
  minIntervalMs: 700,
  durationFactor: 1.2,
  minTailWords: 2,
  minTailChars: 10,
}

const NO_THROTTLE: TentativeThrottle = {
  minIntervalMs: 0,
  durationFactor: 0,
  minTailWords: 0,
  minTailChars: 0,
}

/**
 * What became of a tentative tail update:
 *   - "used": its translation was shown and its source was still the newest tail;
 *   - "staleUsed": shown, but a newer tail had arrived — its source is still a prefix
 *     of the forming line, so the translation is valid for what it covers and a follow-up
 *     request fills in the rest (adoptStaleTail only);
 *   - "discarded": a request came back but its source is no longer a prefix of the forming
 *     line (the tail was rewritten, or the span committed), so it was dropped;
 *   - "merged": the update never got its own request — the throttle coalesced it into a later one.
 */
export type TentativeOutcome = "used" | "staleUsed" | "discarded" | "merged"

/** New behaviour: a tentative translation of the stable tail, locked when the sentence commits. */
export function createTwoLayerPipeline({
  translate,
  onView,
  stableAfter,
  maxCommitChars,
  tentative = true,
  throttle,
  clock = realClock,
  adoptStaleTail = true,
  onTentativeOutcome,
}: PipelineDeps & {
  stableAfter: number
  maxCommitChars: number
  /** False = wait-for-sentence: the forming tail shows untranslated, translation only on commit. */
  tentative?: boolean
  /** Omitted = no throttle (translate every stable tail at once, the pre-throttle behaviour). */
  throttle?: TentativeThrottle
  clock?: Clock
  /**
   * True (default): when a translation returns and its source is still a prefix of the
   * forming line, show it even if a newer tail has since arrived, then fetch the rest.
   * False: the pre-change rule — show only when the source is still the exact newest tail,
   * and discard otherwise (every slower-than-speech request is wasted).
   */
  adoptStaleTail?: boolean
  /** Fires once per tentative tail update, so dev/test can count requests, drops and merges. */
  onTentativeOutcome?: (outcome: TentativeOutcome) => void
}): CaptionPipeline {
  let segmenter = createTwoLayerSegmenter({ stableAfter, maxCommitChars })
  let committed: CaptionSegment[] = []
  let forming = ""
  const committedTranslations = new Map<number, string>()

  // Single-flight, latest-wins tentative translation of the stable tail, trailing-throttled.
  const th = throttle ?? NO_THROTTLE
  let wanted = "" // newest stable tail asked for
  let inFlight = false
  let inFlightSource = "" // source text of the in-flight request, to test if it is superseded
  let inFlightAbort: AbortController | null = null
  let tentativeSource = "" // the tail `tentativeTranslation` belongs to
  let tentativeTranslation = ""
  let lastDispatchAt = Number.NEGATIVE_INFINITY
  let lastDurationMs = 0
  let timer: unknown = null // a scheduled trailing dispatch, waiting out the throttle gap
  let pendingDispatch = false

  // Word-level prefix test, exact (the segmenter's own granularity): is `prefix` the
  // leading whole words of `full`? Used both to gate the shown tentative and to decide
  // a returned translation is still valid for the current forming line. Exact, not
  // punctuation/case-normalized — normalizing would let a pulled-back period ("see." vs
  // "see,") pass and reintroduce the false-commit the stable-prefix guard prevents.
  const isWordPrefix = (prefix: string, full: string): boolean => {
    if (!prefix) return false
    if (prefix === full) return true
    return full.startsWith(`${prefix} `)
  }

  const emit = () => {
    const lines: CaptionLine[] = committed.map((segment) => {
      const translation = committedTranslations.get(segment.id) ?? ""
      return {
        key: `c${segment.id}`,
        text: segment.text,
        translation,
        translatedText: translation ? segment.text : undefined,
      }
    })
    if (forming) {
      // Only show the tentative translation when its source is still a prefix of the tail.
      const translation = isWordPrefix(tentativeSource, forming) ? tentativeTranslation : ""
      // The translation covers only the stable tail that was sent, not the whole forming line.
      lines.push({
        key: `f${committed.length}`,
        text: forming,
        translation,
        translatedText: translation ? tentativeSource : undefined,
        tentative: true,
      })
    }
    onView({ lines })
  }

  const wordCount = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0)
  const tooShort = (t: string) => wordCount(t) < th.minTailWords || t.length < th.minTailChars
  const minGapMs = () => Math.max(th.minIntervalMs, Math.round(th.durationFactor * lastDurationMs))

  // A streamed partial shows under the same prefix gate as the final result, but
  // never touches the request/outcome counts — it is one in-flight request shown early.
  const applyPartial = (source: string, partial: string) => {
    if (!partial) return
    const showable = adoptStaleTail ? isWordPrefix(source, forming) : source === wanted
    if (!showable) return
    tentativeSource = source
    tentativeTranslation = partial
    emit()
  }

  const dispatch = () => {
    timer = null
    pendingDispatch = false
    const text = wanted
    if (!text || text === tentativeSource || inFlight) return
    inFlight = true
    inFlightSource = text
    const controller = new AbortController()
    inFlightAbort = controller
    const startedAt = clock.now()
    lastDispatchAt = startedAt
    const settle = () => {
      inFlight = false
      inFlightSource = ""
      inFlightAbort = null
      lastDurationMs = clock.now() - startedAt
    }
    void translate(text, { signal: controller.signal, onPartial: (p) => applyPartial(text, p) })
      .then((translation) => {
        settle()
        const latest = text === wanted
        // Adopt the translation while its source is still a prefix of the forming line;
        // only the exact-latest check when adoptStaleTail is off. A commit or a rewritten
        // tail makes the source no longer a prefix, and then it is dropped.
        const showable = adoptStaleTail ? isWordPrefix(text, forming) : latest
        if (showable) {
          tentativeSource = text
          tentativeTranslation = translation
          emit()
          onTentativeOutcome?.(latest ? "used" : "staleUsed")
        } else {
          onTentativeOutcome?.("discarded")
        }
        scheduleTentative() // fetch the newer tail, if any
      })
      .catch(() => {
        // A request we aborted because its source was superseded is a discard, same as one
        // that returned too late to show; a genuine failure is neither counted nor retried here.
        const aborted = controller.signal.aborted
        settle()
        if (aborted) onTentativeOutcome?.("discarded")
        scheduleTentative()
      })
  }

  // Abort the in-flight request once a commit or a rewrite has made its source no longer a
  // prefix of the forming line: its output can never be shown, so it should stop holding a
  // connection and quota. A request whose source is still a prefix may yet be adopted, so it runs on.
  const abortSupersededRequest = () => {
    if (inFlight && inFlightAbort && !isWordPrefix(inFlightSource, forming)) inFlightAbort.abort()
  }

  // Dispatch now if the throttle gap has elapsed, else arm a trailing timer for the latest tail.
  const scheduleTentative = () => {
    if (!tentative || !wanted || wanted === tentativeSource || tooShort(wanted)) return
    if (inFlight || pendingDispatch) return
    const waitMs = lastDispatchAt + minGapMs() - clock.now()
    if (waitMs <= 0) {
      dispatch()
    } else {
      pendingDispatch = true
      timer = clock.setTimeout(dispatch, waitMs)
    }
  }

  const cancelPendingDispatch = () => {
    if (timer !== null) clock.clearTimeout(timer)
    timer = null
    pendingDispatch = false
  }

  const refreshTentative = (translatable: string) => {
    if (!tentative) return // wait-for-sentence: forming tail stays untranslated until commit
    // A new tail supersedes one that was waiting out the throttle gap but never sent: it merged.
    if (translatable !== wanted && pendingDispatch) onTentativeOutcome?.("merged")
    wanted = translatable
    if (!translatable) {
      cancelPendingDispatch()
      tentativeSource = ""
      tentativeTranslation = ""
      return
    }
    scheduleTentative()
  }

  /** Lock a just-committed sentence, reusing the tentative translation when it is the same text. */
  const lockCommitted = (segments: CaptionSegment[]) => {
    for (const segment of segments) {
      if (segment.text === tentativeSource && tentativeTranslation) {
        committedTranslations.set(segment.id, tentativeTranslation)
        continue
      }
      void translate(segment.text)
        .then((translation) => {
          committedTranslations.set(segment.id, translation)
          emit()
        })
        .catch(() => {})
    }
  }

  return {
    reset() {
      segmenter = createTwoLayerSegmenter({ stableAfter, maxCommitChars })
      committed = []
      forming = ""
      committedTranslations.clear()
      wanted = ""
      if (inFlightAbort) inFlightAbort.abort()
      inFlight = false
      inFlightSource = ""
      inFlightAbort = null
      tentativeSource = ""
      tentativeTranslation = ""
      cancelPendingDispatch()
      lastDispatchAt = Number.NEGATIVE_INFINITY
      lastDurationMs = 0
    },
    handleEvent(event) {
      const snapshot = segmenter.push(event)
      committed = snapshot.committed
      forming = snapshot.forming
      if (snapshot.newlyCommitted.length > 0) {
        lockCommitted(snapshot.newlyCommitted)
        // A commit consumes the tentative tail; cancel a dispatch still waiting on the gap
        // and drop the shown tentative so the next partial re-seeds it.
        cancelPendingDispatch()
        tentativeSource = ""
        tentativeTranslation = ""
      }
      // Now that `forming` is updated, stop an in-flight request the new tail has superseded.
      abortSupersededRequest()
      refreshTentative(snapshot.translatable)
      emit()
    },
  }
}
