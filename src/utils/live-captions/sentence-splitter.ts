import { endsSentence } from "@/utils/subtitles/processor/punctuation"
import { splitIntoWords } from "@/utils/subtitles/segment-words"

const CJK = "\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}"
const CJK_PATTERN = new RegExp(`[${CJK}]`, "u")
const LETTER_OR_NUMBER_PATTERN = /[\p{L}\p{N}]/u
const SPACED_LETTER_PATTERN = new RegExp(`(?![${CJK}])[\\p{L}\\p{N}]`, "u")
/** Some services put a space between the words of Japanese or Chinese. */
const SPACE_IN_CJK_PATTERN = new RegExp(`(?<=[${CJK}。、，！？])\\s+(?=[${CJK}。、，！？])`, "gu")

const CJK_END_MARKS = "。！？｡"
const LATIN_END_MARKS = ".!?"
const CLAUSE_MARKS = "、，；：,;:"
const CLOSING_MARK_PATTERN = /[\p{Pe}\p{Pf}"']/u
const LEADING_MARKS_PATTERN = /^[\s\p{Pe}\p{Pf}。！？｡.!?…、，；：,;:]+/u
const CJK_QUOTE_OPENERS = "「『"
const CJK_QUOTE_CLOSERS = "」』"
/** 「…。」と言った: the quotation is part of a longer sentence. */
const QUOTE_CONTINUATION_PATTERN = /^(?:と|って|という|など|の|を|に|が|は|も|で)/u

/**
 * Where a Japanese sentence ends when the service gives no punctuation: a polite ending with no
 * particle after it that carries the sentence on (ですが, ますので, でしたら).
 */
const JAPANESE_ENDING_PATTERN =
  /(?:です|でした|ます|ました|ません|ましょう|でしょう|ください)(?:よね|よ|ね)?(?=[\p{L}\p{N}])(?!か|が|から|け|し|と|って|の|も|ら|よ|ね|ます|でし|です|で|た|に)/gu
const JAPANESE_ENDING_MIN_LENGTH = 35

/**
 * How many Latin letters take as long to say as one Chinese or Japanese character, so that a
 * limit in letters means about the same time in each. Kana are said faster than Chinese characters.
 */
const LETTERS_PER_CJK_CHARACTER = 3.3
const LETTERS_PER_CJK_CHARACTER_WITH_KANA = 2.3
/** By script, not script extension: that would take in the "。" of Chinese. */
const KANA_PATTERN = /[\p{sc=Hiragana}\p{sc=Katakana}]/u

export interface SentenceSplitterOptions {
  /** Text counts as stable once this many transcripts in a row agree on it. */
  stableAfter: number
  /** The most Latin letters a sentence may hold before it is cut without a full stop. */
  maxLetters: number
}

export interface SplitResult {
  /** Sentences that end here for good, in order. Never given twice, never taken back. */
  sentences: string[]
  /** What was said after them, as the service has it now. */
  tail: string
  /** The start of `tail` that has stopped changing: the part worth translating early. */
  stableTail: string
}

/** The length of a text in Latin letters: how long it takes to say, whatever its script. */
export function getSpokenLength(text: string): number {
  const perCharacter = KANA_PATTERN.test(text)
    ? LETTERS_PER_CJK_CHARACTER_WITH_KANA
    : LETTERS_PER_CJK_CHARACTER
  let length = 0
  for (const char of text) length += CJK_PATTERN.test(char) ? perCharacter : 1
  return length
}

/** Whether `prefix` is the start of `text` and does not end inside a word of it. */
export function isWholeWordPrefix(prefix: string, text: string): boolean {
  if (!prefix || !text.startsWith(prefix)) return false
  const next = text[prefix.length]
  return (
    next === undefined ||
    /\s/.test(next) ||
    CJK_PATTERN.test(next) ||
    CJK_PATTERN.test(prefix.at(-1)!)
  )
}

function getCommonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length)
  let length = 0
  while (length < max && a[length] === b[length]) length++
  return length
}

/**
 * Where `committed` ends in `text`, a later version of the same speech in which the service may
 * have reworded it: the prefix of `text` that takes the fewest edits, the longest of equals.
 */
function findCommittedEnd(committed: string, text: string): number {
  if (text.startsWith(committed)) return committed.length

  const isLetter = (char: string) => LETTER_OR_NUMBER_PATTERN.test(char)
  const textIsLetter = Array.from({ length: text.length }, (_, i) => isLetter(text[i]!))
  let costs = Array.from({ length: text.length + 1 }, (_, i) => i)
  for (const char of committed.split("")) {
    const charIsLetter = isLetter(char)
    const next = [costs[0]! + 1]
    for (let i = 0; i < text.length; i++) {
      // A mark is never a rewording of a letter: that would take the next sentence's first one.
      const change = char === text[i] ? 0 : charIsLetter === textIsLetter[i] ? 1 : 2
      next.push(Math.min(costs[i]! + change, costs[i + 1]! + 1, next[i]! + 1))
    }
    costs = next
  }
  return costs.lastIndexOf(Math.min(...costs))
}

/** How far two transcripts agree, without the start of a word that differs: "the" and "then". */
function getAgreedLength(a: string, b: string): number {
  let length = getCommonPrefixLength(a, b)
  const isInsideWord = () =>
    SPACED_LETTER_PATTERN.test(b[length - 1] ?? "") &&
    (SPACED_LETTER_PATTERN.test(a[length] ?? "") || SPACED_LETTER_PATTERN.test(b[length] ?? ""))
  while (isInsideWord()) length--
  return length
}

function normalize(text: string): string {
  return text.trimStart().replace(SPACE_IN_CJK_PATTERN, "")
}

function isInsideQuote(text: string): boolean {
  let depth = 0
  for (const char of text) {
    if (CJK_QUOTE_OPENERS.includes(char)) depth++
    else if (CJK_QUOTE_CLOSERS.includes(char)) depth = Math.max(0, depth - 1)
  }
  return depth > 0
}

/** The end of the first sentence that full stops mark in `text`, looking no further than `limit`. */
function findMarkedEnd(text: string, limit: number): number | undefined {
  for (let i = 0; i < limit; i++) {
    const isCjkMark = CJK_END_MARKS.includes(text[i]!)
    if (!isCjkMark && !LATIN_END_MARKS.includes(text[i]!)) continue

    let end = i + 1
    while (
      end < text.length &&
      (CJK_END_MARKS.includes(text[end]!) ||
        LATIN_END_MARKS.includes(text[end]!) ||
        CLOSING_MARK_PATTERN.test(text[end]!))
    ) {
      end++
    }
    if (end > limit) return undefined

    const sentence = text.slice(0, end)
    const rest = text.slice(end)
    i = end - 1
    if (!LETTER_OR_NUMBER_PATTERN.test(sentence) || isInsideQuote(sentence)) continue
    if (CJK_QUOTE_CLOSERS.includes(sentence.at(-1)!)) {
      if (!rest || QUOTE_CONTINUATION_PATTERN.test(rest)) continue
    }
    if (!isCjkMark) {
      // "3." may yet become "3.5", and "example." "example.com".
      if (rest ? /^[^\s\p{Lo}]/u.test(rest) : /\d\.$/.test(sentence)) continue
      if (!endsSentence(sentence)) continue
    }
    return end
  }
  return undefined
}

function findJapaneseEnding(text: string, limit: number): number | undefined {
  for (const match of text.matchAll(JAPANESE_ENDING_PATTERN)) {
    const end = match.index + match[0].length
    if (end >= limit) return undefined
    if (
      getSpokenLength(text.slice(0, end)) >= JAPANESE_ENDING_MIN_LENGTH &&
      !isInsideQuote(text.slice(0, end))
    ) {
      return end
    }
  }
  return undefined
}

/** The best place to cut a sentence that has run past `maxLetters`: after a clause, else a word. */
function findForcedEnd(text: string, limit: number, maxLetters: number): number | undefined {
  if (getSpokenLength(text.slice(0, limit)) <= maxLetters) return undefined

  let position = 0
  let wordEnd = 0
  let clauseEnd = 0
  for (const word of splitIntoWords(text)) {
    position = text.indexOf(word, position) + word.length
    const length = getSpokenLength(text.slice(0, position).trimEnd())
    if (position > limit || length > maxLetters) break
    wordEnd = position
    if (CLAUSE_MARKS.includes(word.trimEnd().at(-1)!) && length >= maxLetters * 0.4) {
      clauseEnd = position
    }
  }
  // One word longer than the limit is still one word.
  return clauseEnd || wordEnd || splitIntoWords(text)[0]?.length
}

/**
 * Cuts the growing transcript of live speech into sentences. Works on characters, not on words
 * between spaces, so that Japanese and Chinese are cut like any other language.
 *
 * One splitter follows one transcript that a service keeps rewriting; `finish` ends it and makes
 * the splitter ready for the next.
 */
export class SentenceSplitter {
  private readonly stableAfter: number
  private readonly maxLetters: number
  private committed = ""
  /** The latest transcripts, oldest first: one fewer than have to agree. */
  private previous: string[] = []

  constructor({ stableAfter, maxLetters }: SentenceSplitterOptions) {
    this.stableAfter = stableAfter
    this.maxLetters = maxLetters
  }

  /**
   * @param transcript All of the transcript so far, not only what is new.
   * @param settled The start of it that the service says it will not change, when it says so.
   * Without it, text is stable once `stableAfter` transcripts agree on it.
   */
  update(transcript: string, settled = ""): SplitResult {
    const text = normalize(transcript)
    const settledLength = getCommonPrefixLength(normalize(settled), text)
    const agreedLength =
      this.previous.length < this.stableAfter - 1
        ? 0
        : Math.min(...this.previous.map((earlier) => getAgreedLength(earlier, text)), text.length)
    this.previous = [...this.previous, text].slice(-(this.stableAfter - 1))
    return this.split(text, Math.max(settledLength, agreedLength))
  }

  /** The transcript is final: whatever is left of it becomes sentences too. */
  finish(transcript: string): string[] {
    const text = normalize(transcript)
    const { sentences, tail } = this.split(text, text.length)
    this.committed = ""
    this.previous = []
    return LETTER_OR_NUMBER_PATTERN.test(tail) ? [...sentences, tail] : sentences
  }

  private split(text: string, stableLength: number): SplitResult {
    let start = this.committed ? findCommittedEnd(this.committed, text) : 0
    if (start > 0) start += LEADING_MARKS_PATTERN.exec(text.slice(start))?.[0].length ?? 0

    const sentences: string[] = []
    for (;;) {
      const rest = text.slice(start)
      const end = this.findEnd(rest, Math.max(0, stableLength - start))
      if (end === undefined) break
      sentences.push(rest.slice(0, end).trim())
      start += end
      this.committed = text.slice(0, start)
    }

    const tail = text.slice(start).trim()
    const tailStart = text.length - text.slice(start).trimStart().length
    return { sentences, tail, stableTail: this.getStableTail(tail, stableLength - tailStart) }
  }

  private findEnd(text: string, limit: number): number | undefined {
    const { maxLetters } = this
    const ends = [findMarkedEnd(text, limit), findJapaneseEnding(text, limit)]
    const end = Math.min(...ends.filter((candidate) => candidate !== undefined))
    if (Number.isFinite(end) && getSpokenLength(text.slice(0, end)) <= maxLetters) return end
    return findForcedEnd(text, limit, maxLetters)
  }

  private getStableTail(tail: string, length: number): string {
    if (length >= tail.length) return tail
    let end = 0
    for (const word of splitIntoWords(tail)) {
      const wordStart = tail.indexOf(word, end)
      if (wordStart + word.trimEnd().length > length) break
      end = wordStart + word.length
    }
    return tail.slice(0, end).trim()
  }
}
