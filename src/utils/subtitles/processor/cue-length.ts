import {
  LONGEST_LINE_CHARS_CJK,
  LONGEST_LINE_CHARS_KOREAN,
  LONGEST_LINE_CHARS_THAI,
  LONGEST_LINE_WORDS,
} from "@/utils/constants/subtitles"
import { getTextLength } from "@/utils/subtitles/utils"
import { endsClause } from "./punctuation"

// Each run takes in the punctuation and spaces that follow its characters.
const CJK_RUN_PATTERN =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}][\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{P}\s]*/gu
const KOREAN_RUN_PATTERN = /\p{scx=Hangul}[\p{scx=Hangul}\p{P}\s]*/gu
const THAI_RUN_PATTERN =
  /[\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}][\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}\p{P}\s]*/gu
/** Thai and Lao mark no end of a clause or sentence, so nothing in the text tells one. */
const UNMARKED_SCRIPT_PATTERN = /[\p{scx=Thai}\p{scx=Lao}]$/u
const NON_LETTER_PATTERN = /[^\p{L}']/gu
/** A cut this close to either end of a line leaves a stub, so it is made only if no other can be. */
const MIN_PART_RATIO = 0.25
const STUB_COST = 10

const toWordSet = (words: string): ReadonlySet<string> => new Set(words.split(" "))
/** English words that start a clause: a line reads well cut before one. */
const CLAUSE_STARTERS = toWordSet(
  "and but or so because although though if unless until while when where which who whose that " +
    "since before after whether whereas",
)
/** English words that lean on the next one: a line cut after one stops in the middle of a phrase. */
const LEANING_WORDS = toWordSet(
  "a an the this these my your his her its our their of to in on at by for from with as than into " +
    "about like is are was were be been am do does did have has had will would can could should " +
    "may might must not very more most and but or so because although though if unless until " +
    "while when where which who whose that since whether whereas " +
    "i'm you're we're they're it's he's she's that's i've you've we've they've " +
    "don't doesn't didn't isn't aren't wasn't weren't can't couldn't won't wouldn't shouldn't " +
    "mr mrs ms dr prof st mt vs fig approx",
)

/** How badly a line reads cut between two words: 0 after a clause, up to 3 inside a phrase. */
function cutCost(before: string, after: string): number {
  if (endsClause(before)) return 0
  if (UNMARKED_SCRIPT_PATTERN.test(before.trimEnd())) return 1
  const bareWord = (word: string) =>
    word.toLowerCase().replaceAll("’", "'").replace(NON_LETTER_PATTERN, "")
  if (LEANING_WORDS.has(bareWord(before))) return 3
  return CLAUSE_STARTERS.has(bareWord(after)) ? 1 : 2
}

/** Added to what a cut before the word at `index` costs. */
type PlaceCost = (index: number) => number

/** Where to cut the words in two, or null when there is no place to. */
function findCut(words: string[], placeCost: PlaceCost): number | null {
  const total = words.reduce((length, word) => length + word.length, 0)
  let best: number | null = null
  let bestCost = Number.POSITIVE_INFINITY
  let before = 0

  for (let index = 1; index < words.length; index++) {
    before += words[index - 1]!.length
    const leavesStub = Math.min(before, total - before) < total * MIN_PART_RATIO
    // At most 0.5, so it only settles which of two equally good cuts is nearer the middle.
    const offCenter = Math.abs(before / total - 0.5)
    const cost =
      cutCost(words[index - 1]!, words[index]!) +
      (leavesStub ? STUB_COST : 0) +
      offCenter +
      placeCost(index)
    if (cost < bestCost) {
      best = index
      bestCost = cost
    }
  }

  return best
}

/**
 * Whether a text fits one line, `times` as long as a short one. Told from the letters, each script
 * using up its share of its own limit: AI subtitles come without a language, and a line can mix
 * scripts.
 */
export function fitsOneLine(text: string, times: number): boolean {
  let used = 0
  const words = [
    { pattern: CJK_RUN_PATTERN, longest: LONGEST_LINE_CHARS_CJK },
    { pattern: KOREAN_RUN_PATTERN, longest: LONGEST_LINE_CHARS_KOREAN },
    { pattern: THAI_RUN_PATTERN, longest: LONGEST_LINE_CHARS_THAI },
  ].reduce(
    (rest, { pattern, longest }) =>
      rest.replace(pattern, (run) => {
        used += run.length / longest
        return " "
      }),
    text.trim(),
  )
  return used + getTextLength(words, false) / LONGEST_LINE_WORDS <= times
}

/** The words in as many lines as it takes for each to fit. */
export function splitIntoLines(words: string[], times: number, placeCost: PlaceCost): string[][] {
  const split = (line: string[], offset: number): string[][] => {
    if (fitsOneLine(line.join(""), times)) return [line]
    const cut = findCut(line, (index) => placeCost(offset + index))
    if (cut === null) return [line]
    return [...split(line.slice(0, cut), offset), ...split(line.slice(cut), offset + cut)]
  }

  return split(words, 0)
}
