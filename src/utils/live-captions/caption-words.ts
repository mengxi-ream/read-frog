import type { SpeakerTurn } from "./protocol"
import { splitIntoWords } from "@/utils/subtitles/segment-words"

/** Words come out one at a time, this far apart. */
export const WORD_INTERVAL_MS = 60
/** The more words wait, the closer together they come, so that the last is at most this late. */
const MAX_WAIT_MS = 1_500
/** More than fills the lines on screen, for a box that is put up in the middle of captions. */
const MAX_WORDS = 120

/** How long a word may still be corrected. The recognizer hardly ever changes its mind after a second. */
export const CORRECTABLE_MS = 1_500

/** The speaker of what the reader's own microphone hears. The server's are numbers. */
export const READER_SPEAKER = "me"

export interface CaptionWord {
  /** Higher than that of every word before it, and never used again. */
  id: number
  text: string
  /** Left out where the server does not tell speakers apart. */
  speaker?: string
}

export interface WordQueue {
  /** What is on screen, oldest first. A new array each time it changes. */
  words: () => CaptionWord[]
  /** Adds to the end. The text brings its own spaces. */
  append: (text: string, speaker?: string) => void
  /** Begins what is appended next apart from what is there. */
  separate: () => void
  /** Takes back that many of the last characters appended for the reader, or for all others. */
  retract: (length: number, isReader?: boolean) => void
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
    append(text, speaker) {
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
      words.push(...pieces.map((piece) => ({ id: nextId++, text: piece, speaker })))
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
    retract(length, isReader = false) {
      const before = shown
      let left = length
      for (let index = words.length - 1; index >= 0 && left > 0; index--) {
        const word = words[index]!
        if ((word.speaker === READER_SPEAKER) !== isReader) continue
        words.splice(index, 1)
        if (index < shown) shown--
        if (word.text.length > left) {
          // To the end, where its new id belongs and what replaces the rest comes.
          words.push({ ...word, id: nextId++, text: word.text.slice(0, -left) })
        }
        left -= word.text.length
      }
      if (shown !== before) onChange()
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

interface Heard {
  text: string
  /** Who says each character of it. */
  speakers: (string | undefined)[]
}

function toHeard(turns: readonly { speaker?: string; text: string }[]): Heard {
  let text = ""
  const speakers: Heard["speakers"] = []
  for (const turn of turns) {
    const said = turn.text.trim().replace(SPACE_BETWEEN_WIDE_PATTERN, "")
    if (!said) continue
    const isJoined = !text || (ENDS_WIDE_PATTERN.test(text) && STARTS_WIDE_PATTERN.test(said))
    text += isJoined ? said : ` ${said}`
    while (speakers.length < text.length) speakers.push(turn.speaker)
  }
  return { text, speakers }
}

/** The same words by somebody else are not the same: they belong on a line of their own. */
function getCommonLength(a: Heard, b: Heard): number {
  let length = 0
  while (
    length < a.text.length &&
    a.text[length] === b.text[length] &&
    a.speakers[length] === b.speakers[length]
  )
    length++
  return length
}

/**
 * Turns what a recognizer hears, which it rewrites as it goes, into words on screen. They are shown
 * as soon as they are heard and corrected while they are new; older ones stay as they are.
 */
export function createSpokenWords(queue: WordQueue, isReader = false) {
  /** The utterance as heard last, and when each character of it came to be what it is. */
  let heard: Heard = { text: "", speakers: [] }
  let heardAt: number[] = []
  /** The start of it that is in the queue. */
  let given = 0

  const isInsideWord = (index: number) =>
    IN_WORD_PATTERN.test(heard.text[index - 1] ?? "") &&
    IN_WORD_PATTERN.test(heard.text[index] ?? "")

  const appendFrom = (start: number) => {
    const { text, speakers } = heard
    for (let from = start, to = start; from < text.length; from = to) {
      while (to < text.length && speakers[to] === speakers[from]) to++
      queue.append(text.slice(from, to), speakers[from])
    }
  }

  const hear = (next: Heard) => {
    const common = getCommonLength(heard, next)
    const now = Date.now()
    const isCorrectable = common >= given || now - heardAt[common]! < CORRECTABLE_MS
    heard = next
    heardAt = Array.from({ length: next.text.length }, (_, index) =>
      index < common ? heardAt[index]! : now,
    )
    if (common < given) {
      if (isCorrectable) {
        queue.retract(given - common, isReader)
        given = common
        // Taken back to its start, it is still apart from the utterance before.
        if (given === 0) queue.separate()
      } else {
        // What is there stays, and the rest goes on after it.
        given = Math.min(given, heard.text.length)
        while (isInsideWord(given)) given++
      }
    }
    appendFrom(given)
    given = heard.text.length
  }

  return {
    /** @param event A transcript of the whole utterance so far; a final one ends the utterance. */
    handleEvent({
      kind,
      text,
      turns,
    }: {
      kind: "partial" | "final"
      text: string
      turns?: SpeakerTurn[]
    }) {
      hear(toHeard(isReader ? [{ speaker: READER_SPEAKER, text }] : (turns ?? [{ text }])))
      if (kind === "partial") return
      heard = { text: "", speakers: [] }
      heardAt = []
      given = 0
      queue.separate()
    },
  }
}
