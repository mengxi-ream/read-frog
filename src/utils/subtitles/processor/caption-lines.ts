import type { SubtitlesFragment } from "../types"
import type { CaptionWord } from "./caption-words"
import type { SubtitlesSentenceCut } from "@/types/config/subtitles"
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
const LINE_LENGTH: Record<SubtitlesSentenceCut, number> = { short: 1, whole: 2 }

/** A sentence shorter than this goes with the next one: "Okay." alone is gone before it is read. */
const BRIEF_SENTENCE_MS = 1500

/**
 * What it costs to break a line where the AI marked no pause. Dearer than anything `cutCost` adds,
 * so once it has marked some, `splitIntoLines` only chooses between them and the clause ends.
 */
const NOT_A_PAUSE_COST = 20

function splitIntoSentences(words: readonly CaptionWord[]): CaptionWord[][] {
  const sentences: CaptionWord[][] = []
  for (const word of words) {
    const sentence = sentences.at(-1)
    const previous = sentence?.at(-1)
    if (previous && !previous.endsSentence && word.start - previous.end <= PAUSE_TIMEOUT_MS) {
      sentence!.push(word)
    } else {
      sentences.push([word])
    }
  }
  return sentences
}

function breakSentence(sentence: readonly CaptionWord[], times: number): CaptionWord[][] {
  const hasPauses = sentence.some((word) => word.isPause)
  let offset = 0
  return splitIntoLines(
    sentence.map((word) => word.text),
    times,
    (index) => {
      const before = sentence[index - 1]!
      return !hasPauses || before.isPause || endsClause(before.text) ? 0 : NOT_A_PAUSE_COST
    },
  ).map((line) => sentence.slice(offset, (offset += line.length)))
}

const textOf = (words: readonly CaptionWord[]) => words.map((word) => word.text).join("")

/** Whether the first is over too soon to be a line of its own, or is said as the second is. */
function goesWithNext(sentence: readonly CaptionWord[], next: readonly CaptionWord[]): boolean {
  const end = sentence.at(-1)!.end
  const start = next[0]!.start
  return (
    start < end || (end - sentence[0]!.start < BRIEF_SENTENCE_MS && start - end <= PAUSE_TIMEOUT_MS)
  )
}

function cutAtSentences(words: readonly CaptionWord[], times: number): CaptionLine[] {
  const groups: CaptionWord[][] = []
  for (const sentence of splitIntoSentences(words)) {
    const last = groups.at(-1)
    if (
      last &&
      goesWithNext(last, sentence) &&
      fitsOneLine(textOf(last) + textOf(sentence), times)
    ) {
      last.push(...sentence)
    } else {
      groups.push([...sentence])
    }
  }
  const last = words.at(-1)
  return groups.flatMap((group) =>
    breakSentence(group, times).map((line) => {
      const end = line.at(-1)!
      return {
        text: textOf(line).trim(),
        start: line[0]!.start,
        end: end.end,
        // Where the words go on uncut, how far its sentence goes is not known.
        ...(!end.endsSentence && end !== last && { isContinued: true as const }),
      }
    }),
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
      .some((line) => !line.at(-1)!.isPause && !endsClause(line.at(-1)!.text)),
  )
}

/** The words in lines: by their sentences where those are known, by our own rules elsewhere. */
export function cutIntoLines(
  words: readonly CaptionWord[],
  language: string,
  cut: SubtitlesSentenceCut,
): CaptionLine[] {
  const stretches: CaptionWord[][] = []
  for (const word of words) {
    const stretch = stretches.at(-1)
    if (stretch && stretch[0]!.isCut === word.isCut) {
      stretch.push(word)
    } else {
      stretches.push([word])
    }
  }
  return stretches.flatMap((stretch) =>
    stretch[0]!.isCut
      ? cutAtSentences(stretch, LINE_LENGTH[cut])
      : optimizeSubtitles(
          stretch.map(({ text, start, end }) => ({ text, start, end })),
          language,
        ),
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
