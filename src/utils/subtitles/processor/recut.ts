import type { SubtitlesFragment } from "../types"
import { PAUSE_TIMEOUT_MS } from "@/utils/constants/subtitles"
import { getSeparatorBetween, splitIntoWords } from "@/utils/subtitles/segment-words"
import { normalizeForAlignment } from "./alignment"
import { isCutInsideClause, splitIntoLines } from "./cue-length"

/** Below this share of the words found in the model's answer, its cuts are not to be trusted. */
const MIN_MATCHED_WORDS = 0.9
/** Less than one step of `cutCost`: the model's cut wins only between places that read alike. */
const MODEL_CUT_BONUS = -0.75

/** The cues word by word, each with the space after it, a cue's time shared out by length. */
export function splitCuesIntoWords(cues: SubtitlesFragment[]): SubtitlesFragment[] {
  return cues.flatMap(({ text, start, end }, cueIndex) => {
    const next = cues[cueIndex + 1]
    const words = splitIntoWords(text)
    const length = words.join("").length
    let offset = 0
    return words.map((word, index) => {
      const wordStart = offset
      offset += word.length
      const timeAt = (at: number) => Math.round(start + ((end - start) * at) / length)
      const isLast = index === words.length - 1
      return {
        text: isLast && next ? word + getSeparatorBetween(text.trim(), next.text.trim()) : word,
        start: timeAt(wordStart),
        end: timeAt(offset),
      }
    })
  })
}

/** For each word, the index of its copy in `copies`, or -1: the longest run of matches in order. */
function matchWords(words: string[], copies: string[]): number[] {
  const width = copies.length + 1
  const longest = new Uint16Array((words.length + 1) * width)
  for (let i = words.length - 1; i >= 0; i--) {
    for (let j = copies.length - 1; j >= 0; j--) {
      longest[i * width + j] =
        words[i] === copies[j]
          ? longest[(i + 1) * width + j + 1]! + 1
          : Math.max(longest[(i + 1) * width + j]!, longest[i * width + j + 1]!)
    }
  }

  const matches = Array.from<number>({ length: words.length }).fill(-1)
  let j = 0
  for (let i = 0; i < words.length && j < copies.length; i++) {
    while (j < copies.length && words[i] !== copies[j]) {
      if (longest[(i + 1) * width + j]! >= longest[i * width + j + 1]!) break
      j++
    }
    if (j < copies.length && words[i] === copies[j]) matches[i] = j++
  }
  return matches
}

interface MatchedWord {
  /** Its place among the words that were given. */
  index: number
  /** Its place among the words of the answer, or -1. */
  copy: number
}

/** The words, marks alone left out, found in the model's answer. Null when too few of them are. */
function matchAnswer(
  words: string[],
  cues: SubtitlesFragment[],
): { spoken: MatchedWord[]; cueStarts: Set<number> } | null {
  const copies: string[] = []
  const cueStarts = new Set<number>()
  for (const cue of cues) {
    cueStarts.add(copies.length)
    copies.push(...splitIntoWords(cue.text).map(normalizeForAlignment).filter(Boolean))
  }

  const spoken = words.flatMap((word, index) => {
    const text = normalizeForAlignment(word)
    return text ? [{ text, index }] : []
  })
  const matches = matchWords(
    spoken.map(({ text }) => text),
    copies,
  )
  if (matches.filter((copy) => copy >= 0).length < spoken.length * MIN_MATCHED_WORDS) return null
  return { spoken: spoken.map(({ index }, i) => ({ index, copy: matches[i]! })), cueStarts }
}

/** Whether a model's cues are in the words it was given, and not, say, a translation of them. */
export function isInSameWords(words: string[], cues: SubtitlesFragment[]): boolean {
  return matchAnswer(words, cues) !== null
}

/**
 * The words cut where the model's cues cut them. Only its cuts are taken: a transcript's words and
 * punctuation are right as they are, while a model can repeat a sentence or leave one out, and
 * its times are a guess. A cut counts where the words on both sides of it are found in the answer
 * next to each other, and one inside a clause only if the line is too long without it: weaker
 * models cut where they reach the limit. Null when the answer is in other words
 * (`isInSameWords`).
 */
export function cutWordsLikeCues(
  words: SubtitlesFragment[],
  cues: SubtitlesFragment[],
): SubtitlesFragment[] | null {
  const answer = matchAnswer(
    words.map((word) => word.text),
    cues,
  )
  if (!answer) return null
  const { spoken, cueStarts } = answer

  const starts = [0]
  const cutsInsideClause = new Set<number>()
  for (let i = 1; i < spoken.length; i++) {
    const { index, copy } = spoken[i]!
    const before = words[index - 1]!
    const word = words[index]!
    const isModelCut = copy > 0 && spoken[i - 1]!.copy === copy - 1 && cueStarts.has(copy)
    const isAfterPause = word.start - before.end > PAUSE_TIMEOUT_MS
    if (isAfterPause || (isModelCut && !isCutInsideClause(before.text, word.text))) {
      starts.push(index)
    } else if (isModelCut) {
      cutsInsideClause.add(index)
    }
  }

  return starts.flatMap((start, i) => {
    let offset = start
    const lines = splitIntoLines(
      words.slice(start, starts[i + 1]).map((word) => word.text),
      (index) => (cutsInsideClause.has(start + index) ? MODEL_CUT_BONUS : 0),
    )
    return lines.map((line) => {
      const first = words[offset]!
      offset += line.length
      return { text: line.join("").trim(), start: first.start, end: words[offset - 1]!.end }
    })
  })
}
