import type { SplitResult } from "./sentence-splitter"
import type { CaptionContext } from "./translation-context"
import { splitIntoWords } from "@/utils/subtitles/segment-words"
import { getSpokenLength, isWholeWordPrefix, SentenceSplitter } from "./sentence-splitter"
import { getPreviousSentences, keepShownUntilLonger } from "./translation-context"

/** Text is stable once this many transcripts in a row agree on it. */
const STABLE_AFTER = 2
/** Two lines of the caption box: a sentence that runs on past it is cut. */
const MAX_SENTENCE_LETTERS = 160

/** The least time between two translations of the sentence being said. */
const MIN_INTERVAL_MS = 400
/** How many translations of it may be under way at once. */
const MAX_REQUESTS = 3
/**
 * How long the translation of the sentence being said stays before it is reworded. Machine
 * translators word nearly every longer text anew, too often to be read.
 */
const MIN_REWORD_INTERVAL_MS = 2_000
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
  /** Whether more of `translation` is to come, or what there is may still change. */
  translating: boolean
  tentative?: boolean
}

export interface CaptionView {
  lines: CaptionLine[]
}

export interface CaptionPipelineOptions {
  translate: TranslateCaption
  onView: (view: CaptionView) => void
  /**
   * Whether to translate a sentence while it is being said, or only once it has ended. Asked
   * each time, so the answer can change while captions run.
   */
  isProvisional?: () => boolean
}

interface Sentence {
  text: string
  /** Until its own has begun to arrive, what was shown while it was being said. */
  translation: string
  translating: boolean
}

interface ShownTranslation {
  source: string
  translation: string
  /** False while it is still being generated: then it stands for less than `source`. */
  complete: boolean
  /** The request it comes from. A higher one is of later text. */
  requestId: number
}

interface ProvisionalRequest {
  id: number
  source: string
  abort: AbortController
  result: Promise<string>
  /** Where the translation goes as it is generated: a finished sentence may take it over. */
  onPartial: (translation: string) => void
}

/**
 * What of the sentence being said to translate now. All but the last word, which is still being
 * heard: to wait until the rest is stable too would show each word about half a second later.
 */
function getTranslatable({ tail, stableTail }: SplitResult): string {
  const heard = splitIntoWords(tail).slice(0, -1).join("").trim()
  return heard.length > stableTail.length ? heard : stableTail
}

const END_MARKS_PATTERN = /[\s.,;:!?…。，、；：！？]+$/u

/** Translators end every text like a sentence, and the mark would go again with the next word. */
function dropEndMarks(translation: string): string {
  return translation.replace(END_MARKS_PATTERN, "")
}

/** One session of captions. Made anew for each, so nothing late can reach the next one. */
function createSession({ translate, onView, isProvisional = () => true }: CaptionPipelineOptions) {
  const splitter = new SentenceSplitter({
    stableAfter: STABLE_AFTER,
    maxLetters: MAX_SENTENCE_LETTERS,
  })
  const ended = new AbortController()
  const sentences: Sentence[] = []

  /** The sentence being said, the part of it worth translating, and the translation of its start. */
  let forming = ""
  let translatable = ""
  let shown: ShownTranslation | undefined
  /** The last of them that was complete: what a new one is asked to keep to. */
  let completed: ShownTranslation | undefined
  /** A newer complete one that rewords `shown`, until it may take its place. */
  let held: ShownTranslation | undefined
  let rewordTimer: ReturnType<typeof setTimeout> | undefined
  let nextRewordAt = 0

  /** Oldest first. More than one, so that a slow service does not hold up what was said since. */
  let requests: ProvisionalRequest[] = []
  let lastRequestId = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let nextRequestAt = 0
  let failures = 0
  let lastFailedId = 0
  /** The last finished sentence got no translation, nor has anything since. */
  let isFailing = false

  const emit = () => {
    if (ended.signal.aborted) return
    const lines: CaptionLine[] = sentences.map(({ text, translation, translating }, index) => ({
      key: `c${index}`,
      text,
      translation,
      translating,
    }))
    if (forming) {
      const current =
        isProvisional() && shown && isWholeWordPrefix(shown.source, forming) ? shown : undefined
      lines.push({
        key: `f${sentences.length}`,
        text: forming,
        translation: dropEndMarks(current?.translation ?? ""),
        translating: !current?.complete || current.source !== forming,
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
    sentence: Sentence,
    context: CaptionContext,
    started?: ProvisionalRequest,
  ) => {
    const onPartial = (partial: string) => {
      const next = keepShownUntilLonger(sentence.translation, partial)
      if (next === sentence.translation) return
      sentence.translation = next
      emit()
    }
    const ask = () => translate(sentence.text, { context, signal: ended.signal, onPartial })
    if (started) started.onPartial = onPartial
    let translation = await (started?.result ?? ask()).catch(() => "")
    // A service that is down for good gets one request a sentence, not two.
    if (!translation && !isFailing && !ended.signal.aborted) {
      await wait(FINAL_RETRY_WAIT_MS)
      if (!ended.signal.aborted) translation = await ask().catch(() => "")
    }
    isFailing = !translation
    if (translation) sentence.translation = translation
    sentence.translating = false
    emit()
  }

  const finishSentences = (texts: string[]) => {
    for (const text of texts) {
      const previousSentences = getPreviousSentences(sentences)
      const own = [held, shown].find((it) => it?.complete && it.source === text)
      const current = shown && isWholeWordPrefix(shown.source, text) ? shown : undefined
      const translating = !own
      const sentence = {
        text,
        translation: own?.translation ?? dropEndMarks(current?.translation ?? ""),
        translating,
      }
      sentences.push(sentence)
      if (translating) {
        const context = { previousSentences, shown: getContextShown(text) }
        // Already on its way: it becomes the sentence's own, and is no longer provisional.
        const started = requests.find((request) => request.source === text)
        requests = requests.filter((request) => request !== started)
        void translateSentence(sentence, context, started)
      }
      shown = undefined
      completed = undefined
      dropHeld()
      nextRewordAt = 0
    }
  }

  const getContextShown = (text: string): CaptionContext["shown"] =>
    completed && isWholeWordPrefix(completed.source, text)
      ? { source: completed.source, translation: completed.translation }
      : undefined

  const dropHeld = () => {
    clearTimeout(rewordTimer)
    held = undefined
  }

  /** Shows at once what only adds to the translation on screen, and rewords that at intervals. */
  const present = (next: ShownTranslation) => {
    dropHeld()
    const before = dropEndMarks(shown?.translation ?? "")
    const isRewording = !next.translation.startsWith(before)
    const delay = nextRewordAt - Date.now()
    if (isRewording && delay > 0) {
      held = next
      rewordTimer = setTimeout(() => {
        if (isWholeWordPrefix(next.source, forming)) present(next)
        else dropHeld()
      }, delay)
      return
    }
    if (isRewording || !before) nextRewordAt = Date.now() + MIN_REWORD_INTERVAL_MS
    shown = next
    if (next.complete) completed = next
    emit()
  }

  const requestProvisional = () => {
    const source = translatable
    const id = ++lastRequestId
    const abort = new AbortController()
    const show = (translation: string, complete: boolean) => {
      if (!isWholeWordPrefix(source, forming)) return
      const next = { source, translation, complete, requestId: id }
      const newest = held ?? shown
      if (!newest || newest.requestId <= id) present(next)
      else if (complete && !(completed && completed.requestId > id)) completed = next
    }
    const request: ProvisionalRequest = {
      id,
      source,
      abort,
      onPartial(partial) {
        const before = dropEndMarks(shown?.translation ?? "")
        if (partial.length > before.length && partial.startsWith(before)) show(partial, false)
      },
      result: translate(source, {
        context: {
          previousSentences: getPreviousSentences(sentences),
          shown: getContextShown(source),
        },
        signal: AbortSignal.any([abort.signal, ended.signal]),
        onPartial: (partial) => request.onPartial(partial),
      }),
    }
    requests.push(request)
    nextRequestAt = Date.now() + MIN_INTERVAL_MS

    const settle = (translation: string) => {
      if (!requests.includes(request)) return
      requests = requests.filter((other) => other !== request)
      if (translation) {
        failures = 0
        isFailing = false
        show(translation, true)
        dropRequests((other) => other.id < id)
      } else if (id > lastFailedId) {
        // Those sent before this failed count with it, as one.
        lastFailedId = lastRequestId
        nextRequestAt =
          Date.now() + Math.min(MAX_FAILURE_WAIT_MS, FAILURE_WAIT_MS * 2 ** failures++)
      }
      scheduleProvisional()
    }
    request.result.then(settle, () => settle(""))
  }

  const scheduleProvisional = () => {
    clearTimeout(timer)
    if (!isProvisional() || ended.signal.aborted || requests.length >= MAX_REQUESTS) return
    if (!translatable || requests.at(-1)?.source === translatable) return
    const newest = held ?? shown
    if (newest?.complete && newest.source === translatable) return
    if (
      splitIntoWords(translatable).length < MIN_WORDS ||
      getSpokenLength(translatable) < MIN_LETTERS
    ) {
      return
    }
    const delay = nextRequestAt - Date.now()
    if (delay <= 0) requestProvisional()
    else timer = setTimeout(scheduleProvisional, delay)
  }

  const dropRequests = (isUnwanted: (request: ProvisionalRequest) => boolean) => {
    const unwanted = requests.filter(isUnwanted)
    requests = requests.filter((request) => !unwanted.includes(request))
    for (const { abort } of unwanted) abort.abort()
  }

  /** What was asked for has been reworded, so its translation could not be shown. */
  const dropOutdatedRequests = () =>
    dropRequests(({ source }) => !isWholeWordPrefix(source, forming))

  return {
    update(transcript: string) {
      const result = splitter.update(transcript)
      finishSentences(result.sentences)
      forming = result.tail
      translatable = getTranslatable(result)
      dropOutdatedRequests()
      scheduleProvisional()
      emit()
    },
    finish(transcript: string) {
      finishSentences(splitter.finish(transcript))
      forming = ""
      translatable = ""
      dropOutdatedRequests()
      emit()
    },
    end() {
      clearTimeout(timer)
      dropHeld()
      ended.abort()
    },
  }
}

/**
 * Turns what a recognizer hears into caption lines with translations. A sentence is translated
 * while it is being said, which may still change, and once more when it ends. From then on its
 * text stays, and its translation too once that one is complete. Knows
 * nothing of the page, the provider or the service.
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
