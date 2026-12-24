import type { SubtitlesFragment } from "../types"
import {
  LONGEST_CUE_CHARS_CJK,
  LONGEST_CUE_CHARS_THAI,
  LONGEST_CUE_WORDS,
} from "@/utils/constants/subtitles"
import { splitIntoWords } from "@/utils/subtitles/segment-words"
import { getTextLength } from "@/utils/subtitles/utils"
import { normalizeForAlignment } from "./alignment"
import { endsClause } from "./punctuation"

// Each run takes in the punctuation and spaces that follow its characters.
const CJK_RUN_PATTERN =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}][\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{P}\s]*/gu
const THAI_RUN_PATTERN =
  /[\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}][\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}\p{P}\s]*/gu
/** Thai and Lao mark no end of a clause or sentence, so nothing in the text tells one. */
const UNMARKED_SCRIPT_PATTERN = /[\p{scx=Thai}\p{scx=Lao}]$/u
const STARTS_UNMARKED_SCRIPT_PATTERN = /^\p{P}*[\p{scx=Thai}\p{scx=Lao}]/u
const NON_LETTER_PATTERN = /[^\p{L}']/gu
/** A cut this close to either end of a cue leaves a stub, so it is made only if no other can be. */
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

/** From this cost on, a cut falls inside a clause. */
const CUT_INSIDE_CLAUSE = 2

/** How badly a line reads cut between two words: 0 after a clause, up to 3 inside a phrase. */
function cutCost(before: string, after: string): number {
  if (endsClause(before)) return 0
  if (UNMARKED_SCRIPT_PATTERN.test(before.trimEnd())) return 1
  const bareWord = (word: string) =>
    word.toLowerCase().replaceAll("’", "'").replace(NON_LETTER_PATTERN, "")
  if (LEANING_WORDS.has(bareWord(before))) return 3
  return CLAUSE_STARTERS.has(bareWord(after)) ? 1 : CUT_INSIDE_CLAUSE
}

/** Whether a cut the model made falls inside a clause. */
export function isCutInsideClause(before: string, after: string): boolean {
  // A Thai or Lao sentence can end in a number or an English word. `cutCost` does not know this,
  // or a line with no cut of the model's could be cut between a number and what it counts.
  if (STARTS_UNMARKED_SCRIPT_PATTERN.test(after)) return false
  return cutCost(before, after) >= CUT_INSIDE_CLAUSE
}

/** Added to what a cut before the word at `index` costs: infinite where there can be none. */
type PlaceCost = (index: number) => number

/** Where to cut the words in two, or null when there is no place to. */
function findCut(words: string[], placeCost: PlaceCost): number | null {
  const total = words.reduce((length, word) => length + word.length, 0)
  // A mark makes no line of its own: `retimeCuesFromFragments` cannot tell when it is said, and
  // the whole chunk then goes without the length limit.
  const isSpoken = (word: string) => normalizeForAlignment(word) !== ""
  const firstSpoken = words.findIndex(isSpoken)
  const lastSpoken = words.findLastIndex(isSpoken)
  let best: number | null = null
  let bestCost = Number.POSITIVE_INFINITY
  let before = 0

  for (let index = 1; index < words.length; index++) {
    before += words[index - 1]!.length
    if (index <= firstSpoken || index > lastSpoken) continue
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
 * Whether a cue is longer than one may be. Told from the letters, each script using up its share
 * of its own limit: AI subtitles come without a language, and a line can mix scripts.
 */
function isTooLong(text: string): boolean {
  let used = 0
  const words = [
    { pattern: CJK_RUN_PATTERN, longest: LONGEST_CUE_CHARS_CJK },
    { pattern: THAI_RUN_PATTERN, longest: LONGEST_CUE_CHARS_THAI },
  ].reduce(
    (rest, { pattern, longest }) =>
      rest.replace(pattern, (run) => {
        used += run.length / longest
        return " "
      }),
    text.trim(),
  )
  return used + getTextLength(words, false) / LONGEST_CUE_WORDS > 1
}

/**
 * The words in as many lines as it takes for none to be longer than a cue may be. A line with no
 * place left to cut stays long.
 */
export function splitIntoLines(words: string[], placeCost: PlaceCost = () => 0): string[][] {
  const split = (line: string[], offset: number): string[][] => {
    if (!isTooLong(line.join(""))) return [line]
    const cut = findCut(line, (index) => placeCost(offset + index))
    if (cut === null) return [line]
    return [...split(line.slice(0, cut), offset), ...split(line.slice(cut), offset + cut)]
  }

  return split(words, 0)
}

/**
 * Cuts the cues longer than one may be. The new cues share the old one's time by length;
 * `retimeCuesFromFragments` then gives them the times of the fragments they came from. For that,
 * and because nothing says when a word inside a fragment is spoken, a cue is cut only where one
 * of its fragments ends: one that is a single long fragment stays whole. Cues that do not spell
 * out the fragments have no such places, and are cut between any two words.
 */
export function limitCueLength(
  cues: SubtitlesFragment[],
  fragments: SubtitlesFragment[],
): SubtitlesFragment[] {
  const fragmentTexts = fragments.map((fragment) => normalizeForAlignment(fragment.text))
  const cueTexts = cues.map((cue) => normalizeForAlignment(cue.text))
  const spellOutFragments = fragmentTexts.join("") === cueTexts.join("")
  const fragmentEnds = new Set<number>()
  let fragmentEnd = 0
  for (const text of fragmentTexts) {
    fragmentEnd += text.length
    fragmentEnds.add(fragmentEnd)
  }

  let cueStart = 0
  return cues.flatMap((cue, index) => {
    const words = splitIntoWords(cue.text)
    const positions: number[] = []
    let position = cueStart
    for (const word of words) {
      positions.push(position)
      position += normalizeForAlignment(word).length
    }
    cueStart += cueTexts[index]!.length

    const lines = splitIntoLines(words, (before) =>
      !spellOutFragments || fragmentEnds.has(positions[before]!) ? 0 : Number.POSITIVE_INFINITY,
    )
    if (lines.length === 1) return [cue]

    const length = words.join("").length
    let offset = 0
    const timeAt = (at: number) => Math.round(cue.start + ((cue.end - cue.start) * at) / length)
    return lines.map((line) => {
      const text = line.join("")
      const start = timeAt(offset)
      offset += text.length
      return { ...cue, text: text.trim(), start, end: timeAt(offset) }
    })
  })
}
