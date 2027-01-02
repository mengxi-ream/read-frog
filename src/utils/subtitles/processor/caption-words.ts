import type { SubtitlesFragment } from "../types"
import { getSeparatorBetween, splitIntoWords } from "@/utils/subtitles/segment-words"
import { endsSentence, goesOnAfterQuote, startsWithSmallLetter } from "./punctuation"

/** One word of a track, with the spaces after it. */
export interface CaptionWord {
  text: string
  start: number
  end: number
  /** Whether its cue ends after it: a phrase, in captions people wrote. */
  endsCue: boolean
  /** Whether it is known where the sentences around it end. Until it is, `optimizeSubtitles` cuts. */
  isCut: boolean
  /** As its marks have it until the AI tells: Thai shows nothing where a sentence ends. */
  endsSentence: boolean
  /** A speaker can pause after it, inside a sentence: where a line too long is broken. */
  isPause: boolean
}

const CHEVRONS_PATTERN = />>/g
const WHITESPACE_PATTERN = /\s+/g
const LETTER_OR_NUMBER_PATTERN = /[\p{L}\p{N}]/u
const CLOSING_MARK_PATTERN = /^[\p{Pe}\p{Pf}]/u
/** The same mark opens and closes. */
const TWO_WAY_MARK_PATTERN = /^["♪]/
const CAPITAL_PATTERN = /^\p{Lu}/u
/** A day or an ordinal: "am 3. Oktober", "im 20. Jahrhundert". */
const SHORT_NUMBER_PATTERN = /(?<!\p{N})\p{N}{1,2}\.\s*$/u
/** How many letters long the silence after a sentence is, as measured on captions that time each word. */
const SENTENCE_PAUSE_LETTERS = 4

/**
 * The cues word by word, each with the spaces after it. A cue's time is shared out by length, so
 * a sentence that starts inside one starts about when it is said, not with the cue.
 */
export function splitCuesIntoWords(
  cues: readonly SubtitlesFragment[],
): (SubtitlesFragment & Pick<CaptionWord, "endsCue">)[] {
  return cues.flatMap((cue, cueIndex) => {
    const next = cues[cueIndex + 1]
    const words = joinLoneMarks(splitIntoWords(cue.text))
    const sizes = words.map((word, index) =>
      index < words.length - 1 && endsSentence(word)
        ? word.length + SENTENCE_PAUSE_LETTERS
        : word.length,
    )
    const total = sizes.reduce((sum, size) => sum + size, 0)
    const start = Math.round(cue.start)
    // YouTube gives some words an end before their start.
    const duration = Math.max(0, Math.round(cue.end) - start)
    const timeAt = (size: number) => start + Math.round((duration * size) / total)
    let size = 0
    return words.map((word, index) => {
      const wordStart = timeAt(size)
      size += sizes[index]!
      const isLast = index === words.length - 1
      return {
        text:
          isLast && next
            ? word.trimEnd() + getSeparatorBetween(word.trim(), next.text.trim())
            : word,
        start: wordStart,
        end: timeAt(size),
        endsCue: isLast,
      }
    })
  })
}

/**
 * "left. - Why?": a mark alone is no word. It goes with the one before it in its sentence, and after
 * a sentence with the next one, unless it closes what that sentence opened: "« Tu viens ? »".
 */
function joinLoneMarks(words: string[]): string[] {
  const joined: string[] = []
  let opening = ""
  const isClosing = (mark: string, index: number) => {
    if (CLOSING_MARK_PATTERN.test(mark)) return true
    if (!TWO_WAY_MARK_PATTERN.test(mark)) return false
    const before = words.slice(0, index).join("").split(mark[0]!).length - 1
    return before % 2 === 1 || index === words.length - 1
  }
  for (const [index, word] of words.entries()) {
    const previous = joined.at(-1)
    if (LETTER_OR_NUMBER_PATTERN.test(word)) {
      joined.push(opening + word)
      opening = ""
    } else if (
      opening ||
      previous === undefined ||
      (endsSentence(previous) && !isClosing(word, index))
    ) {
      opening += word
    } else {
      joined[joined.length - 1] = previous + word
    }
  }
  return opening ? [...joined, opening] : joined
}

export function toCaptionWords(
  fragments: readonly SubtitlesFragment[],
  language: string,
): CaptionWord[] {
  const cues = fragments.flatMap((fragment) => {
    const text = fragment.text
      .replace(CHEVRONS_PATTERN, " ")
      .replace(WHITESPACE_PATTERN, " ")
      .trim()
    return text ? [{ ...fragment, text }] : []
  })
  const words = splitCuesIntoWords(cues).map(({ text, start, end, endsCue }) => ({
    text,
    start,
    end,
    endsCue,
    isCut: false,
    endsSentence: endsSentence(text),
    isPause: false,
  }))
  goOnAfterMarks(words, language)
  return words
}

/** Takes back the sentence ends whose mark stands inside a sentence, as what comes next tells. */
function goOnAfterMarks(words: CaptionWord[], language: string) {
  const ends = words.flatMap((word, index) => {
    const next = words[index + 1]
    return word.endsSentence && next ? [{ word, next: next.text }] : []
  })
  const count = (isSuch: (text: string) => boolean) =>
    ends.filter(({ next }) => isSuch(next)).length
  // Some captions are written in small letters alone.
  const hasCapitals = count((text) => CAPITAL_PATTERN.test(text)) >= count(startsWithSmallLetter)
  // German writes its months and other nouns with a capital.
  const isGerman = language.split("-")[0] === "de"
  for (const { word, next } of ends) {
    if (
      (hasCapitals && startsWithSmallLetter(next)) ||
      (isGerman && SHORT_NUMBER_PATTERN.test(word.text)) ||
      // What comes in the next cue is nearly always a new sentence.
      (!word.endsCue && goesOnAfterQuote(word.text, next))
    ) {
      word.endsSentence = false
    }
  }
}

/** Speech written with its marks ends about five sentences in a hundred words. */
const FEWEST_SENTENCES_PER_WORD = 0.015

/** Whether the words come without the marks that tell where their sentences end. */
export function lacksSentenceMarks(words: readonly CaptionWord[]): boolean {
  const ends = words.filter((word) => word.endsSentence).length
  return ends < words.length * FEWEST_SENTENCES_PER_WORD
}
