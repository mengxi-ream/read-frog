import type { CaptionContext } from "./translation-context"
import { splitIntoWords } from "@/utils/subtitles/segment-words"
import { getSpokenLength, isWholeWordPrefix, SentenceSplitter } from "./sentence-splitter"
import { getPreviousSentences, keepShownUntilLonger } from "./translation-context"

/** Text is stable once this many transcripts in a row agree on it. */
const STABLE_AFTER = 2
/** Two lines of the caption box: a sentence that runs on past it is cut. */
const MAX_SENTENCE_LETTERS = 160

/** The least time between two translations of the sentence being said. */
const MIN_INTERVAL_MS = 700
/** Also wait this many times what the last one took, so that a slow service is asked less. */
const DURATION_FACTOR = 1.2
/** Too little to be worth translating before more is said. */
const MIN_WORDS = 2
const MIN_LETTERS = 10

/** After a failure, provisional translations wait this long, and twice as long after each more. */
const FAILURE_WAIT_MS = 2_000
const MAX_FAILURE_WAIT_MS = 30_000
const FINAL_RETRY_WAIT_MS = 1_000

export interface TranslateCaptionOptions {
  context: CaptionContext
  signal: AbortSignal
  /** Takes the translation so far, whole, each time more of it is generated. */
  onPartial?: (translation: string) => void
}

/** Rejects, or resolves to an empty text, when there is no translation. */
export type TranslateCaption = (text: string, options: TranslateCaptionOptions) => Promise<string>

export interface CaptionLine {
  /** `c<n>` for finished sentence n, `f<n>` for the same sentence while it is being said. */
  key: string
  text: string
  translation: string
  /** What `translation` translates: for a sentence being said, often only the start of `text`. */
  translatedText?: string
  tentative?: boolean
}

export interface CaptionView {
  lines: CaptionLine[]
}

export interface CaptionPipelineOptions {
  translate: TranslateCaption
  onView: (view: CaptionView) => void
  /** Whether to translate a sentence while it is being said, or only once it has ended. */
  provisional?: boolean
}

interface Sentence {
  text: string
  translation: string
}

interface ShownTranslation {
  source: string
  translation: string
  /** False while it is still being generated: then it stands for less than `source`. */
  complete: boolean
}

interface ProvisionalRequest {
  source: string
  abort: AbortController
  result: Promise<string>
}

/** One session of captions. Made anew for each, so nothing late can reach the next one. */
function createSession({ translate, onView, provisional = true }: CaptionPipelineOptions) {
  const splitter = new SentenceSplitter({
    stableAfter: STABLE_AFTER,
    maxLetters: MAX_SENTENCE_LETTERS,
  })
  const ended = new AbortController()
  const sentences: Sentence[] = []

  /** The sentence being said, the part of it that is stable, and the translation of its start. */
  let forming = ""
  let stable = ""
  let shown: ShownTranslation | undefined

  /** One at a time: speech outruns translation, and only the latest text matters. */
  let request: ProvisionalRequest | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let nextRequestAt = 0
  let failures = 0

  const emit = () => {
    if (ended.signal.aborted) return
    const lines: CaptionLine[] = sentences.map(({ text, translation }, index) => ({
      key: `c${index}`,
      text,
      translation,
      translatedText: translation ? text : undefined,
    }))
    if (forming) {
      const current = shown && isWholeWordPrefix(shown.source, forming) ? shown : undefined
      lines.push({
        key: `f${sentences.length}`,
        text: forming,
        translation: current?.translation ?? "",
        translatedText: current?.source,
        tentative: true,
      })
    }
    onView({ lines })
  }

  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms)
    })

  const translateSentence = async (
    index: number,
    context: CaptionContext,
    started?: Promise<string>,
  ) => {
    const sentence = sentences[index]!
    const ask = () => translate(sentence.text, { context, signal: ended.signal })
    let translation = await (started ?? ask()).catch(() => "")
    if (!translation && !ended.signal.aborted) {
      await wait(FINAL_RETRY_WAIT_MS)
      if (!ended.signal.aborted) translation = await ask().catch(() => "")
    }
    if (!translation) return
    sentence.translation = translation
    emit()
  }

  const finishSentences = (texts: string[]) => {
    for (const text of texts) {
      const previousSentences = getPreviousSentences(sentences)
      const index = sentences.push({ text, translation: "" }) - 1
      if (shown?.complete && shown.source === text) {
        sentences[index]!.translation = shown.translation
      } else {
        const context = { previousSentences, shown: getContextShown(text) }
        let started: Promise<string> | undefined
        if (request?.source === text) {
          // Already on its way: it becomes the sentence's own, and is no longer provisional.
          started = request.result
          request = undefined
        }
        void translateSentence(index, context, started)
      }
      shown = undefined
    }
  }

  const getContextShown = (text: string): CaptionContext["shown"] =>
    shown?.complete && isWholeWordPrefix(shown.source, text)
      ? { source: shown.source, translation: shown.translation }
      : undefined

  const requestProvisional = () => {
    timer = undefined
    const source = stable
    const abort = new AbortController()
    // Not `AbortSignal.any`: Firefox has it from 124, and the extension supports older ones.
    const abortWithSession = () => abort.abort()
    ended.signal.addEventListener("abort", abortWithSession, { once: true })
    const startedAt = Date.now()
    const isCurrent = () => request?.abort === abort && isWholeWordPrefix(source, forming)
    const result = translate(source, {
      context: {
        previousSentences: getPreviousSentences(sentences),
        shown: getContextShown(source),
      },
      signal: abort.signal,
      onPartial: (partial) => {
        if (!partial || !isCurrent()) return
        const before = shown?.translation ?? ""
        if (before && keepShownUntilLonger(before, partial) === before) return
        shown = { source, translation: partial, complete: false }
        emit()
      },
    })
    request = { source, abort, result }

    const settle = (translation: string) => {
      if (request?.abort !== abort) return
      if (translation) {
        failures = 0
        nextRequestAt =
          startedAt + Math.max(MIN_INTERVAL_MS, DURATION_FACTOR * (Date.now() - startedAt))
        if (isCurrent()) {
          shown = { source, translation, complete: true }
          emit()
        }
      } else {
        nextRequestAt =
          Date.now() + Math.min(MAX_FAILURE_WAIT_MS, FAILURE_WAIT_MS * 2 ** failures++)
      }
      request = undefined
      scheduleProvisional()
    }
    result
      .finally(() => ended.signal.removeEventListener("abort", abortWithSession))
      .then(settle, () => settle(""))
  }

  const scheduleProvisional = () => {
    if (!provisional || ended.signal.aborted || request || timer !== undefined) return
    if (!stable || (shown?.complete && shown.source === stable)) return
    if (splitIntoWords(stable).length < MIN_WORDS || getSpokenLength(stable) < MIN_LETTERS) return
    const delay = nextRequestAt - Date.now()
    if (delay <= 0) requestProvisional()
    else timer = setTimeout(requestIfStillWanted, delay)
  }

  const requestIfStillWanted = () => {
    timer = undefined
    scheduleProvisional()
  }

  /** What was asked for has been reworded, so its translation could not be shown. */
  const dropOutdatedRequest = () => {
    if (!request || isWholeWordPrefix(request.source, forming)) return
    const { abort } = request
    request = undefined
    nextRequestAt = Date.now() + MIN_INTERVAL_MS
    abort.abort()
  }

  return {
    update(transcript: string) {
      const result = splitter.update(transcript)
      finishSentences(result.sentences)
      forming = result.tail
      stable = result.stableTail
      dropOutdatedRequest()
      scheduleProvisional()
      emit()
    },
    finish(transcript: string) {
      finishSentences(splitter.finish(transcript))
      forming = ""
      stable = ""
      dropOutdatedRequest()
      emit()
    },
    end() {
      clearTimeout(timer)
      ended.abort()
    },
  }
}

/**
 * Turns what a recognizer hears into caption lines with translations. A sentence is translated
 * while it is being said, which may still change, and once more when it ends, after which neither
 * its text nor its translation does. Knows nothing of the page, the provider or the service.
 */
export function createCaptionPipeline(options: CaptionPipelineOptions) {
  let session = createSession(options)
  return {
    /** @param event A transcript of the whole utterance so far; a final one ends the utterance. */
    handleEvent({ kind, text }: { kind: "partial" | "final"; text: string }) {
      if (kind === "final") session.finish(text)
      else session.update(text)
    },
    /** Forgets everything, and stops every request. */
    reset() {
      session.end()
      session = createSession(options)
    },
  }
}
