import type { SubtitlesFragment } from "../../../types"
import type { YoutubeTimedText } from "../types"
import { SENTENCE_END_PATTERN } from "@/utils/constants/subtitles"
import {
  getMaxLength,
  getTextLength,
  getWordSeparator,
  isCJKLanguage,
} from "@/utils/subtitles/utils"

const ESTIMATED_WORD_DURATION_MS = 200

function isSpecialTag(text: string): boolean {
  return text.startsWith("[") && text.endsWith("]")
}

function pushFragment(result: SubtitlesFragment[], fragment: SubtitlesFragment) {
  // Fix previous fragment's end time to avoid overlap
  const last = result.at(-1)
  if (last && last.end > fragment.start) {
    last.end = fragment.start
  }
  result.push(fragment)
}

function flushPendingFragment(
  result: SubtitlesFragment[],
  currentText: string,
  currentStart: number,
  lastSegEnd: number,
): boolean {
  const trimmed = currentText.trim()
  if (trimmed && !isSpecialTag(trimmed)) {
    pushFragment(result, { text: trimmed, start: currentStart, end: lastSegEnd })
    return true
  }
  return false
}

/**
 * Parse ASR scrolling subtitle format
 * 1. Accumulate text across events until separator
 * 2. Use separator events to determine actual end time and trigger output
 * 3. Mark pending split at sentence boundaries, output when separator arrives
 * 4. Filter special tags
 */
export function parseScrollingAsrSubtitles(
  events: YoutubeTimedText[],
  lang?: string,
): SubtitlesFragment[] {
  const result: SubtitlesFragment[] = []
  const wordSeparator = getWordSeparator(lang)
  const isCJK = isCJKLanguage(lang)
  const maxLength = getMaxLength(isCJK)

  // Cross-event buffer
  let currentText = ""
  let currentStart = 0
  let lastSegEnd = 0
  let isFirstSeg = true
  let pendingSplit = false

  for (const event of events) {
    // Separator: update end time and output if pending split
    if (event.aAppend === 1) {
      if (currentText) {
        lastSegEnd = event.tStartMs + (event.dDurationMs || 0)

        if (pendingSplit) {
          flushPendingFragment(result, currentText, currentStart, lastSegEnd)
          currentText = ""
          isFirstSeg = true
          pendingSplit = false
        }
      }
      continue
    }

    if (!event.segs || event.segs.length === 0) continue

    // If pending split and starting new event, output current fragment first
    if (pendingSplit && currentText) {
      flushPendingFragment(result, currentText, currentStart, lastSegEnd)
      currentText = ""
      isFirstSeg = true
      pendingSplit = false
    }

    const segs = event.segs
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i]
      const text = seg!.utf8 || ""
      const offsetMs = seg!.tOffsetMs || 0
      const segStart = event.tStartMs + offsetMs

      // If pending split and this is a new seg, output current fragment first
      if (pendingSplit && currentText) {
        flushPendingFragment(result, currentText, currentStart, lastSegEnd)
        currentText = ""
        isFirstSeg = true
        pendingSplit = false
      }

      if (isFirstSeg && text.trim()) {
        currentStart = segStart
        isFirstSeg = false
      }

      // An event's first seg carries no leading space even when it starts a new
      // word (later segs do), so supply the language's separator across events.
      if (currentText && text && i === 0 && !currentText.endsWith(" ") && !text.startsWith(" ")) {
        currentText += wordSeparator
      }

      currentText += text
      // The final segment owns the rest of the event. A fixed 200 ms estimate
      // can make an entire sentence expire between video timeupdate events,
      // especially when YouTube sends a sentence as one segment.
      const nextSegOffsetMs = segs[i + 1]?.tOffsetMs
      lastSegEnd =
        nextSegOffsetMs !== undefined
          ? Math.max(segStart + ESTIMATED_WORD_DURATION_MS, event.tStartMs + nextSegOffsetMs)
          : Math.max(
              segStart + ESTIMATED_WORD_DURATION_MS,
              event.tStartMs + (event.dDurationMs ?? 0),
            )

      const isSentenceEnd = SENTENCE_END_PATTERN.test(text.trim())
      const textLength = getTextLength(currentText, isCJK)

      // Mark pending split at sentence boundaries or length limit
      if (isSentenceEnd || textLength >= maxLength) {
        pendingSplit = true
      }
    }
  }

  // Handle remaining text after all events
  flushPendingFragment(result, currentText, currentStart, lastSegEnd)

  return result
}
