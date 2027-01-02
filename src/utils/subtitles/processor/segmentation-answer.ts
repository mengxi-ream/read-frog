import type { CaptionWord } from "./caption-words"
import { getSeparatorBetween } from "@/utils/subtitles/segment-words"
import { endsClause, endsSentence } from "./punctuation"

/** What the AI's answer tells of a word: its marks and capitals, and where its sentence ends. */
export type WordCut = Pick<CaptionWord, "text" | "endsSentence" | "isPause">

const LETTER_PATTERN = /[\p{L}\p{N}\p{M}]/u
const MARK_PATTERN = /[\p{Terminal_Punctuation}…]/u
/** With a dash: where the answer has a mark for it, "system –" would become "system –:". */
const TRAILING_MARKS_PATTERN = /[\p{Terminal_Punctuation}…\p{Dash_Punctuation}\s]+$/u
const TRAILING_SPACES_PATTERN = /\s*$/
const PAUSE_PATTERN = /(?:^|\s)\/(?:\s|$)/
const AFTER_LINE_PATTERN = /[\n/]/

/** Above this share of the words not found in it, an answer is not the captions written again. */
const MAX_MISSING_WORDS = 0.1
/** Good answers hold sentences of up to 112 words; those that leave the text uncut go on past 127. */
const LONGEST_SENTENCE_WORDS = 120

/**
 * For each of our letters, the index of its copy in the answer, or -1: the longest run of letters
 * the two share, in order.
 */
function matchLetters(ours: readonly string[], theirs: readonly string[]): number[] {
  const width = theirs.length + 1
  const longest = new Uint16Array((ours.length + 1) * width)
  for (let i = ours.length - 1; i >= 0; i--) {
    for (let j = theirs.length - 1; j >= 0; j--) {
      longest[i * width + j] =
        ours[i] === theirs[j]
          ? longest[(i + 1) * width + j + 1]! + 1
          : Math.max(longest[(i + 1) * width + j]!, longest[i * width + j + 1]!)
    }
  }

  const matches = Array.from<number>({ length: ours.length }).fill(-1)
  for (let i = 0, j = 0; i < ours.length && j < theirs.length;) {
    if (ours[i] === theirs[j]) matches[i++] = j++
    else if (longest[(i + 1) * width + j]! >= longest[i * width + j + 1]!) i++
    else j++
  }
  return matches
}

/** What stands in the answer between a word and the next: marks, a pause, the end of a line. */
function readCut(spelled: string, between: string, next: string | undefined): WordCut {
  const hasPause = PAUSE_PATTERN.test(between)
  const endsLine = between.includes("\n")
  const mark = Array.from(between.split(AFTER_LINE_PATTERN)[0]!).find((char) =>
    MARK_PATTERN.test(char),
  )
  const bare = spelled.trimEnd()
  const word = mark ? bare.replace(TRAILING_MARKS_PATTERN, "") + mark : bare
  // Chinese and Thai captions put a space where a mark could stand: it goes once one does.
  const spaces =
    mark && next ? getSeparatorBetween(bare, next) : TRAILING_SPACES_PATTERN.exec(spelled)![0]
  // A line that ends after a comma is a pause written the other way.
  const isEnd = endsSentence(word) || (endsLine && !hasPause && !endsClause(word))
  return { text: word + spaces, endsSentence: isEnd, isPause: !isEnd && (hasPause || endsLine) }
}

/**
 * Reads the cuts out of an answer that writes the words again, a sentence a line, with " / " at the
 * pauses. The words stay ours, as do their times: a model can repeat a sentence or leave one out.
 * Null when the answer is not our words, cut: now and then it is the words as they were, or
 * something else altogether.
 */
export function readSegmentationAnswer(words: readonly string[], answer: string): WordCut[] | null {
  const ours = words.flatMap((text, word) =>
    Array.from(text).flatMap((char, place) =>
      LETTER_PATTERN.test(char) ? [{ char, word, place }] : [],
    ),
  )
  const chars = Array.from(answer)
  const theirs = chars.flatMap((char, at) => (LETTER_PATTERN.test(char) ? [{ char, at }] : []))
  const matches = matchLetters(
    ours.map(({ char }) => char.toLowerCase()),
    theirs.map(({ char }) => char.toLowerCase()),
  )

  const spelling = words.map((text) => Array.from(text))
  /** Where in the answer each word's last letter is. */
  const ends = new Map<number, number>()
  ours.forEach(({ word, place }, index) => {
    const match = theirs[matches[index]!]
    if (!match) return
    // Letter by letter, and only into a capital: "LRO" stays "LRO" where the answer has "Lro".
    if (match.char !== match.char.toLowerCase()) spelling[word]![place] = match.char
    if (ours[index + 1]?.word !== word) ends.set(word, match.at)
  })

  let missing = 0
  let sentenceLength = 0
  const cuts: WordCut[] = []
  for (const [word, text] of words.entries()) {
    const end = ends.get(word)
    let cut: WordCut = { text, endsSentence: false, isPause: false }
    if (end === undefined) {
      missing++
    } else {
      let next = end + 1
      while (next < chars.length && !LETTER_PATTERN.test(chars[next]!)) next++
      const between = chars.slice(end + 1, next).join("")
      cut = readCut(spelling[word]!.join(""), between, words[word + 1]?.trim())
    }
    sentenceLength = cut.endsSentence ? 0 : sentenceLength + 1
    if (sentenceLength > LONGEST_SENTENCE_WORDS) return null
    cuts.push(cut)
  }
  return missing > words.length * MAX_MISSING_WORDS ? null : cuts
}
