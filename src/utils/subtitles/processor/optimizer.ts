import type { SubtitlesFragment } from "../types"
import { PAUSE_TIMEOUT_MS, SENTENCE_END_PATTERN } from "@/utils/constants/subtitles"
import { isWrittenWithoutSpaces } from "@/utils/subtitles/segment-words"
import { getMaxLength, getTextLength, isCJKLanguage } from "@/utils/subtitles/utils"

const STARTS_WITH_SIGN_PATTERN = /^[[(♪]/

// Preferred target range (best-effort) for rebalancing short lines.
const TARGET_MIN_CJK = 15
const TARGET_MAX_CJK = 25
const TARGET_MIN_NON_CJK = 11
const TARGET_MAX_NON_CJK = 20

function joinPair(left: SubtitlesFragment, right: SubtitlesFragment): SubtitlesFragment {
  return { text: left.text + right.text, start: left.start, end: right.end }
}

function shouldKeepBoundary(left: SubtitlesFragment, right: SubtitlesFragment): boolean {
  const isTimeout = right.start - left.end > PAUSE_TIMEOUT_MS
  const startsWithSign = STARTS_WITH_SIGN_PATTERN.test(right.text)
  return isTimeout || startsWithSign
}

function fillLines(parts: readonly SubtitlesFragment[], isCJK: boolean): SubtitlesFragment[] {
  const lines: SubtitlesFragment[] = []
  const maxLength = getMaxLength(isCJK)
  let length = 0
  let previous: SubtitlesFragment | undefined

  for (const part of parts) {
    const line = lines.at(-1)
    const partLength = getTextLength(part.text, isCJK)
    if (
      !line ||
      !previous ||
      SENTENCE_END_PATTERN.test(previous.text.trimEnd()) ||
      shouldKeepBoundary(previous, part) ||
      length + partLength > maxLength
    ) {
      lines.push(part)
      length = partLength
    } else {
      lines[lines.length - 1] = joinPair(line, part)
      length += partLength
    }
    previous = part
  }

  return lines
}

function rebalanceToTargetRange(lines: SubtitlesFragment[], isCJK: boolean): SubtitlesFragment[] {
  const min = isCJK ? TARGET_MIN_CJK : TARGET_MIN_NON_CJK
  const max = isCJK ? TARGET_MAX_CJK : TARGET_MAX_NON_CJK

  const result: SubtitlesFragment[] = []

  for (let i = 0; i < lines.length; i++) {
    let current = lines[i]!
    let currentLength = getTextLength(current.text, isCJK)

    while (currentLength < min && i + 1 < lines.length) {
      const next = lines[i + 1]!
      const combinedLength = currentLength + getTextLength(next.text, isCJK)

      if (combinedLength > max || shouldKeepBoundary(current, next)) {
        break
      }

      current = joinPair(current, next)
      currentLength = combinedLength
      i++
    }

    result.push(current)
  }

  for (let i = result.length - 1; i > 0; i--) {
    const current = result[i]!
    const currentLength = getTextLength(current.text, isCJK)
    if (currentLength >= min) {
      continue
    }

    const previous = result[i - 1]!
    const combinedLength = getTextLength(previous.text, isCJK) + currentLength

    if (combinedLength > max || shouldKeepBoundary(previous, current)) {
      continue
    }

    result[i - 1] = joinPair(previous, current)
    result.splice(i, 1)
  }

  return result
}

/**
 * Lines of an even length, for captions with nothing to tell where a sentence ends: of parts that
 * stay whole, given with their spaces. The language alone does not tell how to count: AI subtitles
 * come without one, and some tracks are marked as another than they are in.
 */
export function optimizeSubtitles(
  parts: readonly SubtitlesFragment[],
  language: string,
): SubtitlesFragment[] {
  const isCJK =
    isCJKLanguage(language) || isWrittenWithoutSpaces(parts.map((part) => part.text).join(""))
  return rebalanceToTargetRange(fillLines(parts, isCJK), isCJK).map((line) => ({
    ...line,
    text: line.text.trim(),
  }))
}
