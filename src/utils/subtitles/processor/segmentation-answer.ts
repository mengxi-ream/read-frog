import type { CaptionWord } from "./caption-words"
import { getSeparatorBetween } from "@/utils/subtitles/segment-words"
import { endsClause, endsSentence, goesOnAfterQuote, startsWithSmallLetter } from "./punctuation"

/** What the AI's answer tells of a word: its marks and capitals, and where its sentence ends. */
export type WordCut = Pick<CaptionWord, "text" | "endsSentence" | "isPause">

const LETTER_PATTERN = /[\p{L}\p{N}\p{M}]/u
const MARKS_PATTERN = /[\p{Terminal_Punctuation}…]+/u
/**
 * What a mark of the answer takes the place of. With a dash, or "system –" would become
 * "system –:". And with the "|" that Hindi captions can have for "।".
 */
const OWN_MARKS_PATTERN = /\s*[\p{Terminal_Punctuation}…|\p{Dash_Punctuation}]+/u
const BEFORE_LETTERS_PATTERN = /^[^\p{L}\p{N}\p{M}]*/u
const AFTER_LETTERS_PATTERN = /[^\p{L}\p{N}\p{M}]*$/u
const TRAILING_SPACES_PATTERN = /\s*$/
const AFTER_LINE_PATTERN = /[\n/]/
/** "3. Oktober", "II. Dünya Savaşı": the full stop of a number. */
const NUMBER_PATTERN = /(?:\p{N}|^\p{P}*[IVXLC]+)\.$/u

/** Above this share of the words not found in it, an answer is not the captions written again. */
const MAX_MISSING_WORDS = 0.1
/** Few people say a longer one. Long captions that an answer leaves as they were go on past this. */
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

/** The word with the marks that follow it in the answer, `after`, in place of its own. */
function takeMarks(word: string, after: string): string {
  const marks = MARKS_PATTERN.exec(after)
  const tail = AFTER_LETTERS_PATTERN.exec(word)![0]
  if (!marks || MARKS_PATTERN.exec(tail)?.[0] === marks[0]) return word
  const letters = word.slice(0, word.length - tail.length)
  if (OWN_MARKS_PATTERN.test(tail)) return letters + tail.replace(OWN_MARKS_PATTERN, marks[0])
  // 行こう！」 and 行こう」。 differ in which side of the quote the mark is on.
  const isFirst = after.slice(0, marks.index).trim() === ""
  return isFirst ? letters + marks[0] + tail : word + marks[0]
}

/**
 * What stands in the answer between a word and the next: marks, a pause, the end of a line.
 * `nextLetter` is the first of the next word there, `next` the word as we have it.
 */
function readCut(spelled: string, gap: string, nextLetter: string, next = ""): WordCut {
  // The full stop of ".NET" belongs to it, and not to the word before.
  const opening = BEFORE_LETTERS_PATTERN.exec(next)![0]
  const between = opening && gap.endsWith(opening) ? gap.slice(0, -opening.length) : gap
  const hasPause = between.includes("/")
  const endsLine = between.includes("\n")
  const bare = spelled.trimEnd()
  const word = takeMarks(bare, between.split(AFTER_LINE_PATTERN)[0]!)
  // Chinese and Thai captions put a space where a mark could stand: it goes once one does.
  const spaces =
    word !== bare && next
      ? getSeparatorBetween(bare, next)
      : TRAILING_SPACES_PATTERN.exec(spelled)![0]
  // The answer has a line for each sentence. A mark inside one is mostly an end all the same, but
  // also the full stop of a number, or the dots of someone who stops to think.
  const goesOn =
    !endsLine &&
    nextLetter !== "" &&
    (NUMBER_PATTERN.test(word) ||
      startsWithSmallLetter(nextLetter) ||
      goesOnAfterQuote(between, nextLetter))
  // A line that ends after a comma is a pause written the other way.
  const isEnd = endsSentence(word) ? !goesOn : endsLine && !hasPause && !endsClause(word)
  return { text: word + spaces, endsSentence: isEnd, isPause: !isEnd && (hasPause || endsLine) }
}

/**
 * Ends a sentence that goes on too long at the last pause in it. Null where there is none: nothing
 * was cut there.
 */
function endLongSentences(cuts: readonly WordCut[]): WordCut[] | null {
  const ended = [...cuts]
  let start = 0
  let pause = -1
  for (let index = 0; index < ended.length; index++) {
    const cut = ended[index]!
    if (cut.endsSentence) {
      start = index + 1
      continue
    }
    if (cut.isPause) pause = index
    if (index - start < LONGEST_SENTENCE_WORDS) continue
    if (pause < start) return null
    ended[pause] = { ...ended[pause]!, endsSentence: true, isPause: false }
    start = pause + 1
  }
  return ended
}

/**
 * Reads the cuts out of an answer that writes the words again, a sentence a line, with " / " at the
 * pauses. The words stay ours, as do their times: a model can repeat a sentence or leave one out.
 * Null when the answer is not our words, or goes on for `LONGEST_SENTENCE_WORDS` with no end and no
 * pause: now and then a model writes the words as they were, or something else altogether.
 */
export function readSegmentationAnswer(
  captions: readonly string[],
  reply: string,
): WordCut[] | null {
  // Captions can write "é" as two characters, where the answer has the one.
  const words = captions.map((word) => word.normalize("NFC"))
  const answer = reply.normalize("NFC")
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
      cut = readCut(spelling[word]!.join(""), between, chars[next] ?? "", words[word + 1]?.trim())
    }
    cuts.push(cut)
  }
  return missing > words.length * MAX_MISSING_WORDS ? null : endLongSentences(cuts)
}
