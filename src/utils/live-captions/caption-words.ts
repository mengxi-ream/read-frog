import { splitIntoWords } from "@/utils/subtitles/segment-words"

/** Words come out one at a time, this far apart. */
export const WORD_INTERVAL_MS = 60
/** The more words wait, the closer together they come, so that the last is at most this late. */
const MAX_WAIT_MS = 1_500
/** More than fills the lines on screen, for a box that is put up in the middle of captions. */
const MAX_WORDS = 120

/** The recognizer hardly ever changes its mind about text it has left alone this long. */
export const SETTLE_MS = 200
/** How long after the first words of an empty box text is shown before it has settled. */
export const OPENING_MS = 2_000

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
      if (before && hasGap && !(startsWide && endsWide)) pieces[0] = ` ${pieces[0]}`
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

function getCommonLength(a: string, b: string): number {
  let length = 0
  while (length < a.length && a[length] === b[length]) length++
  return length
}

/**
 * Turns what a recognizer hears, which it rewrites as it goes, into words that stay. Text waits
 * until it has settled; only the first words of an empty box do not, and those may still change.
 */
export function createSpokenWords(queue: WordQueue) {
  /** The utterance as heard last, and when each character of it came to be what it is. */
  let heard = ""
  let heardAt: number[] = []
  /** The start of it that is in the queue. */
  let given = 0
  /** The start of it that is not taken back. */
  let settled = 0
  let openingEndsAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const isInsideWord = (index: number) =>
    IN_WORD_PATTERN.test(heard[index - 1] ?? "") && IN_WORD_PATTERN.test(heard[index] ?? "")

  const give = (end: number) => {
    // The space goes with the word after it.
    const length = heard.slice(0, end).trimEnd().length
    if (length <= given) return
    queue.append(heard.slice(given, length))
    given = length
  }

  const giveSettled = () => {
    clearTimeout(timer)
    const now = Date.now()
    const unsettled = heardAt.findIndex((at) => now - at < SETTLE_MS)
    let length = unsettled < 0 ? heard.length : unsettled
    while (isInsideWord(length)) length--
    settled = Math.max(settled, length)
    give(now < openingEndsAt ? heard.length : settled)
    if (unsettled >= 0) timer = setTimeout(giveSettled, heardAt[unsettled]! + SETTLE_MS - now)
  }

  const hear = (text: string) => {
    const next = text.trim().replace(SPACE_BETWEEN_WIDE_PATTERN, "")
    const common = getCommonLength(heard, next)
    const now = Date.now()
    heardAt = Array.from({ length: next.length }, (_, index) =>
      index < common ? heardAt[index]! : now,
    )
    const shown = given
    heard = next
    if (common >= given) return
    if (common >= settled) {
      queue.retract(shown - common)
      given = common
      return
    }
    // Changed after it was let out for good: what is there stays, and the rest goes on after it.
    given = Math.min(given, heard.length)
    while (isInsideWord(given)) given++
    settled = given
  }

  return {
    /** @param event A transcript of the whole utterance so far; a final one ends the utterance. */
    handleEvent({ kind, text }: { kind: "partial" | "final"; text: string }) {
      if (queue.words().length === 0) openingEndsAt = Date.now() + OPENING_MS
      hear(text)
      if (kind === "partial") {
        giveSettled()
        return
      }
      clearTimeout(timer)
      give(heard.length)
      heard = ""
      heardAt = []
      given = 0
      settled = 0
      queue.separate()
    },
    stop: () => clearTimeout(timer),
  }
}
