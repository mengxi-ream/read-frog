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

export type TranslateFn = (text: string) => Promise<string>

export interface CaptionLine {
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
        text: segment.text,
        translation,
        translatedText: translation ? segment.text : undefined,
      }
    })
    if (pending) lines.push({ text: pending, translation: "", tentative: true })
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
      const line = {
        text: event.text,
        translation,
        translatedText: translation ? event.text : undefined,
      }
      if (event.kind === "final") {
        committed = [...committed, line]
        forming = null
      } else {
        forming = line
      }
      emit()
    },
  }
}

/** New behaviour: a tentative translation of the stable tail, locked when the sentence commits. */
export function createTwoLayerPipeline({
  translate,
  onView,
  stableAfter,
  maxCommitChars,
  onTentativeResolved,
}: PipelineDeps & {
  stableAfter: number
  maxCommitChars: number
  /**
   * Fires once per finished tentative translation: `true` when it was shown,
   * `false` when a newer tail had already arrived and the latest-wins guard
   * dropped it. Lets dev/test count wasted translator round-trips.
   */
  onTentativeResolved?: (used: boolean) => void
}): CaptionPipeline {
  let segmenter = createTwoLayerSegmenter({ stableAfter, maxCommitChars })
  let committed: CaptionSegment[] = []
  let forming = ""
  const committedTranslations = new Map<number, string>()

  // Single-flight, latest-wins tentative translation of the stable tail.
  let wanted = "" // newest stable tail asked for
  let inFlight = false
  let tentativeSource = "" // the tail `tentativeTranslation` belongs to
  let tentativeTranslation = ""

  const emit = () => {
    const lines: CaptionLine[] = committed.map((segment) => {
      const translation = committedTranslations.get(segment.id) ?? ""
      return {
        text: segment.text,
        translation,
        translatedText: translation ? segment.text : undefined,
      }
    })
    if (forming) {
      // Only show the tentative translation when it still matches the shown tail.
      const translation = forming.startsWith(tentativeSource) ? tentativeTranslation : ""
      // The translation covers only the stable tail that was sent, not the whole forming line.
      lines.push({
        text: forming,
        translation,
        translatedText: translation ? tentativeSource : undefined,
        tentative: true,
      })
    }
    onView({ lines })
  }

  const kick = () => {
    const text = wanted
    if (!text || text === tentativeSource || inFlight) return
    inFlight = true
    void translate(text)
      .then((translation) => {
        inFlight = false
        const used = text === wanted
        if (used) {
          tentativeSource = text
          tentativeTranslation = translation
          emit()
        }
        onTentativeResolved?.(used)
        if (wanted && wanted !== tentativeSource) kick() // a newer tail arrived meanwhile
      })
      .catch(() => {
        inFlight = false
      })
  }

  const refreshTentative = (translatable: string) => {
    wanted = translatable
    if (!translatable) {
      tentativeSource = ""
      tentativeTranslation = ""
      return
    }
    kick()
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
      inFlight = false
      tentativeSource = ""
      tentativeTranslation = ""
    },
    handleEvent(event) {
      const snapshot = segmenter.push(event)
      committed = snapshot.committed
      forming = snapshot.forming
      if (snapshot.newlyCommitted.length > 0) lockCommitted(snapshot.newlyCommitted)
      // A commit consumes the tentative tail; the next partial re-seeds it.
      if (snapshot.newlyCommitted.length > 0) {
        tentativeSource = ""
        tentativeTranslation = ""
      }
      refreshTentative(snapshot.translatable)
      emit()
    },
  }
}
