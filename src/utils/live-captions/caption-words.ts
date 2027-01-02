import { splitIntoWords } from "@/utils/subtitles/segment-words"

/** Words come out one at a time, this far apart. */
export const WORD_INTERVAL_MS = 60
/** The more words wait, the closer together they come, so that the last is at most this late. */
const MAX_WAIT_MS = 1_500
/** More than fills the lines on screen, for a box that is put up in the middle of captions. */
const MAX_WORDS = 120

/** How long a word may still be corrected. The recognizer hardly ever changes its mind after a second. */
export const CORRECTABLE_MS = 1_500

export interface CaptionWord {
  /** Higher than that of every word before it, and never used again. */
  id: number
  text: string
}

export interface WordQueue {
  /** What is on screen, oldest first. A new array each time it changes. */
  words: () => CaptionWord[]
  /** Adds to the end. The text brings its own spaces. */
  append: (text: string) => void
  /** Begins what is appended next apart from what is there. */
  separate: () => void
  /** Takes back that many of the last characters appended. */
  retract: (length: number) => void
  /** Does not say so through `onChange`. */
  clear: () => void
}

/** With the marks that go with them, which are as wide and need no space either. */
const WIDE = "\\u3000-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef"
const STARTS_WIDE_PATTERN = new RegExp(`^[${WIDE}]`, "u")
const ENDS_WIDE_PATTERN = new RegExp(`[${WIDE}]$`, "u")
const SPACE_BETWEEN_WIDE_PATTERN = new RegExp(`(?<=[${WIDE}])\\s+(?=[${WIDE}])`, "gu")

/** Lets text out word by word at an even pace, whatever the bursts it comes in. */
export function createWordQueue(onChange: () => void): WordQueue {
  /** Shown up to `shown`, and waiting after it. */
  let words: CaptionWord[] = []
  let shown = 0
  let nextId = 0
  let releasedAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let isApart = false

  const release = () => {
    clearTimeout(timer)
    const now = Date.now()
    const before = shown
    let interval = 0
    // More than one where the browser holds timers back, as in a tab that is not seen.
    while (shown < words.length) {
      interval = Math.min(WORD_INTERVAL_MS, MAX_WAIT_MS / (words.length - shown))
      if (now - releasedAt < interval) break
      releasedAt = Math.max(releasedAt + interval, now - MAX_WAIT_MS)
      shown++
    }
    if (shown < words.length) timer = setTimeout(release, releasedAt + interval - now)
    if (shown !== before) onChange()
  }

  return {
    words: () => words.slice(0, shown),
    append(text) {
      const trimmed = text.trim()
      if (!trimmed) return
      const before = words.at(-1)?.text ?? ""
      const startsWide = STARTS_WIDE_PATTERN.test(trimmed)
      const endsWide = ENDS_WIDE_PATTERN.test(before)
      // Soniox puts a space before each phrase, also in Chinese, which has none.
      const hasGap = isApart ? !startsWide && !endsWide : text !== text.trimStart()
      isApart = false
      const pieces = splitIntoWords(trimmed.replace(SPACE_BETWEEN_WIDE_PATTERN, ""))
      if (before && hasGap && before === before.trimEnd() && !(startsWide && endsWide))
        pieces[0] = ` ${pieces[0]}`
      // A queue that was empty lets its first word out at once, not two.
      if (shown === words.length) {
        releasedAt = Math.max(releasedAt, Date.now() - WORD_INTERVAL_MS)
      }
      words.push(...pieces.map((piece) => ({ id: nextId++, text: piece })))
      release()
      const surplus = shown - MAX_WORDS
      if (surplus > 0) {
        words = words.slice(surplus)
        shown -= surplus
      }
    },
    separate() {
      isApart = true
    },
    retract(length) {
      let left = length
      while (left > 0) {
        const last = words.pop()
        if (!last) break
        if (last.text.length > left) {
          words.push({ id: nextId++, text: last.text.slice(0, -left) })
        }
        left -= last.text.length
      }
      if (shown > words.length) {
        shown = words.length
        onChange()
      }
    },
    clear() {
      clearTimeout(timer)
      words = []
      shown = 0
    },
  }
}

/** Part of a word that is written with spaces around it. */
const IN_WORD_PATTERN = new RegExp(`(?![${WIDE}])[\\p{L}\\p{N}'’-]`, "u")
const WORD_PATTERN = new RegExp(`[${WIDE}]|[^\\s${WIDE}]+`, "gu")

function getCommonLength(a: string, b: string): number {
  let length = 0
  while (length < a.length && a[length] === b[length]) length++
  return length
}

/** The words of a text, by which two texts are compared, and where each ends. */
function toComparableWords(text: string) {
  return Array.from(text.matchAll(WORD_PATTERN), (match) => ({
    word: match[0].toLowerCase().replace(/\p{P}/gu, ""),
    end: match.index + match[0].length,
  }))
}

/**
 * How much of `next` says what `said` does, in other words or not: the start of it that takes the
 * fewest words added, left out or replaced, and the longest of those.
 */
function getSaidLength(said: string, next: string): number {
  const nextWords = toComparableWords(next)
  // For each count of words of `next`, how far they are from the words of `said` so far.
  let distances = [0, ...nextWords.map((_, index) => index + 1)]
  for (const { word } of toComparableWords(said)) {
    const row = [distances[0]! + 1]
    for (const [index, other] of nextWords.entries()) {
      const replaced = distances[index]! + (other.word === word ? 0 : 1)
      row.push(Math.min(replaced, distances[index + 1]! + 1, row[index]! + 1))
    }
    distances = row
  }
  const count = distances.lastIndexOf(Math.min(...distances))
  return nextWords[count - 1]?.end ?? 0
}

/**
 * Turns what a recognizer hears, which it rewrites as it goes, into words on screen. They are shown
 * as soon as they are heard and corrected while they are new; older ones stay as they are.
 */
export function createSpokenWords(queue: WordQueue) {
  /** The utterance as it is in the queue, and when each character of it got there. */
  let said = ""
  let saidAt: number[] = []

  const isInsideWord = (index: number) =>
    IN_WORD_PATTERN.test(said[index - 1] ?? "") && IN_WORD_PATTERN.test(said[index] ?? "")

  const hear = (text: string) => {
    const next = text.trim().replace(SPACE_BETWEEN_WIDE_PATTERN, "")
    const now = Date.now()
    const firstNew = saidAt.findIndex((at) => now - at < CORRECTABLE_MS)
    let settled = firstNew < 0 ? said.length : firstNew
    let rest = next.slice(settled)
    if (getCommonLength(said, next) < settled) {
      // What is there stays, and the rest goes on after it.
      while (isInsideWord(settled)) settled++
      rest = next.slice(getSaidLength(said.slice(0, settled), next))
    }

    const kept = settled + getCommonLength(said.slice(settled), rest)
    if (kept < said.length) {
      queue.retract(said.length - kept)
      // Taken back to its start, it is still apart from the utterance before.
      if (kept === 0) queue.separate()
    }
    queue.append(rest.slice(kept - settled))
    said = said.slice(0, settled) + rest
    saidAt = Array.from({ length: said.length }, (_, index) =>
      index < kept ? saidAt[index]! : now,
    )
  }

  return {
    /** @param event A transcript of the whole utterance so far; a final one ends the utterance. */
    handleEvent({ kind, text }: { kind: "partial" | "final"; text: string }) {
      hear(text)
      if (kind === "partial") return
      said = ""
      saidAt = []
      queue.separate()
    },
  }
}
