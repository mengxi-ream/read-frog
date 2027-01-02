import type { SubtitlesFragment } from "../types"
import type { CaptionWord } from "./caption-words"
import type { SubtitlesAiSegmentation } from "@/types/config/subtitles"
import { PAUSE_TIMEOUT_MS } from "@/utils/constants/subtitles"
import { isSameLine } from "@/utils/subtitles/line-key"
import { fitsOneLine, splitIntoLines } from "./cue-length"
import { optimizeSubtitles } from "./optimizer"
import { endsClause } from "./punctuation"

/** One line of the captions: the same one on the video and in the transcript. */
export interface CaptionLine extends SubtitlesFragment {
  /** Set when its sentence goes on in the next line. */
  isContinued?: true
}

/** How many times the length of a short line a line may have. */
const LINE_LENGTH: Record<SubtitlesAiSegmentation, number> = { off: 1, short: 1, whole: 2 }

/** A sentence shorter than this goes with another one: "Okay." alone is gone before it is read. */
const BRIEF_SENTENCE_MS = 1500

/**
 * A longer one is nearly always several with their full stops left out: in the captions of five
 * talks in 46 languages, one sentence in 300 has more words.
 */
const LONGEST_SENTENCE_WORDS = 60

/**
 * What it costs to break a line where nobody pauses: after "3." in "am 3. Oktober", and anywhere
 * else than at a pause in a sentence the AI marked some in. Dearer than anything `cutCost` adds, so
 * that is done only to a part with no other place left in it.
 */
const NOT_A_PAUSE_COST = 20
/** What it costs inside a cue, where nothing marks a pause: a cue people wrote is one phrase. */
const INSIDE_CUE_COST = 1

/** The words in runs, each going on for as long as `goesOn` says of a word and the next. */
function splitIntoRuns(
  words: readonly CaptionWord[],
  goesOn: (word: CaptionWord, next: CaptionWord) => boolean,
): CaptionWord[][] {
  const runs: CaptionWord[][] = []
  for (const word of words) {
    const run = runs.at(-1)
    if (run && goesOn(run.at(-1)!, word)) {
      run.push(word)
    } else {
      runs.push([word])
    }
  }
  return runs
}

/** Each line of a song is one of its own, with "♪" on both sides and no mark where it ends. */
const isLyricEdge = (word: CaptionWord, next: CaptionWord) =>
  word.endsCue && (word.text.trimEnd().endsWith("♪") || next.text.startsWith("♪"))

function splitIntoSentences(words: readonly CaptionWord[]): CaptionWord[][] {
  return splitIntoRuns(
    words,
    (word, next) =>
      !word.endsSentence && next.start - word.end <= PAUSE_TIMEOUT_MS && !isLyricEdge(word, next),
  )
}

/**
 * Marks with no pause after them where they end no sentence: the full stop of "am 3. Oktober", but
 * not the dots of someone who stops to think, and a quote with no space after it, 「行くの？」と.
 */
const INNER_MARK_PATTERN = /(?<!\.)\.\s*$|["'”’」』]$/

const canPauseAfter = ({ text, isPause, endsSentence }: CaptionWord) =>
  isPause || endsSentence || (endsClause(text) && !INNER_MARK_PATTERN.test(text))

function breakSentence(sentence: readonly CaptionWord[], times: number): CaptionWord[][] {
  const hasPauses = sentence.some((word) => word.isPause)
  let offset = 0
  return splitIntoLines(
    sentence.map((word) => word.text),
    times,
    (index) => {
      const before = sentence[index - 1]!
      if (canPauseAfter(before)) return 0
      if (hasPauses || endsClause(before.text)) return NOT_A_PAUSE_COST
      return before.endsCue ? 0 : INSIDE_CUE_COST
    },
  ).map((line) => sentence.slice(offset, (offset += line.length)))
}

const textOf = (words: readonly CaptionWord[]) => words.map((word) => word.text).join("")

const isBrief = (words: readonly CaptionWord[]) =>
  words.at(-1)!.end - words[0]!.start < BRIEF_SENTENCE_MS

/**
 * The sentences, each one that is over too soon to be a line of its own together with the next, or
 * with the one before where the next comes after a silence or makes too long a line.
 */
function joinBriefSentences(sentences: CaptionWord[][], times: number): CaptionWord[][] {
  const silence = (first: CaptionWord[], second: CaptionWord[]) =>
    second[0]!.start - first.at(-1)!.end
  const canJoin = (first: CaptionWord[], second: CaptionWord[]) =>
    silence(first, second) <= PAUSE_TIMEOUT_MS && fitsOneLine(textOf(first) + textOf(second), times)

  const withNext: CaptionWord[][] = []
  for (const sentence of sentences) {
    const last = withNext.at(-1)
    const isSaidTogether = last && silence(last, sentence) < 0
    if (last && (isSaidTogether || isBrief(last)) && canJoin(last, sentence)) {
      last.push(...sentence)
    } else {
      withNext.push([...sentence])
    }
  }

  const joined: CaptionWord[][] = []
  for (const group of withNext) {
    const last = joined.at(-1)
    if (last && isBrief(group) && canJoin(last, group)) {
      last.push(...group)
    } else {
      joined.push(group)
    }
  }
  return joined
}

function cutAtSentences(words: readonly CaptionWord[], times: number): CaptionLine[] {
  // Brief sentences are joined only as far as they fit a line, so several lines are one sentence.
  return joinBriefSentences(splitIntoSentences(words), times).flatMap((sentence) =>
    breakSentence(sentence, times).map((line, index, lines) => ({
      text: textOf(line).trim(),
      start: line[0]!.start,
      end: line.at(-1)!.end,
      ...(index < lines.length - 1 &&
        sentence.length <= LONGEST_SENTENCE_WORDS && { isContinued: true as const }),
    })),
  )
}

/**
 * The sentences too long for a line in which nothing says where to break one: no mark and no
 * pause. Told by the short lines whichever cut is on, so that changing it asks the AI nothing.
 */
export function findSentencesToBreak(words: readonly CaptionWord[]): CaptionWord[][] {
  return splitIntoSentences(words.filter((word) => word.isCut)).filter((sentence) =>
    breakSentence(sentence, LINE_LENGTH.short)
      .slice(0, -1)
      .some((line) => !canPauseAfter(line.at(-1)!)),
  )
}

/** Lines of whole cues, as where one ends is all that is known. One too long for a line is broken. */
function cutAtCues(words: readonly CaptionWord[], language: string): CaptionLine[] {
  const cues = splitIntoRuns(words, (word) => !word.endsCue)
  return optimizeSubtitles(
    cues
      .flatMap((cue) => breakSentence(cue, LINE_LENGTH.short))
      .map((part) => ({ text: textOf(part), start: part[0]!.start, end: part.at(-1)!.end })),
    language,
  )
}

/** The words in lines: by their sentences where those are known, by our own rules elsewhere. */
export function cutIntoLines(
  words: readonly CaptionWord[],
  language: string,
  cut: SubtitlesAiSegmentation,
): CaptionLine[] {
  return splitIntoRuns(words, (word, next) => word.isCut === next.isCut).flatMap((stretch) =>
    stretch[0]!.isCut ? cutAtSentences(stretch, LINE_LENGTH[cut]) : cutAtCues(stretch, language),
  )
}

/** The whole sentence a line is in, as the lines it is broken into. */
export function findSentenceLines(
  lines: readonly CaptionLine[],
  line: SubtitlesFragment,
): CaptionLine[] {
  const index = lines.findIndex((candidate) => isSameLine(candidate, line))
  if (index < 0) return [line]
  let first = index
  let last = index
  while (lines[first - 1]?.isContinued) first--
  while (lines[last]!.isContinued) last++
  return lines.slice(first, last + 1)
}
