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
  /** Begins what is appended next, for the reader or for others, apart from what is there. */
  separate: (isReader?: boolean) => void
  /** Takes back that many of the last characters appended for the reader, or for all others. */
  retract: (length: number, isReader?: boolean) => void
  /** Does not say so through `onChange`. */
  clear: () => void
}

const isReaders = (speaker: string | undefined) => speaker === READER_SPEAKER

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
  /** Whose next words begin apart: the reader's, or the others'. */
  const apart = new Set<boolean>()
  /** The words whose first space came from `separate`, and so is not among the characters appended. */
  const apartIds = new Set<number>()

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
      const wasApart = apart.delete(isReaders(speaker))
      const hasGap = wasApart ? !startsWide && !endsWide : text !== text.trimStart()
      const pieces = splitIntoWords(trimmed.replace(SPACE_BETWEEN_WIDE_PATTERN, ""))
      if (before && hasGap && before === before.trimEnd() && !(startsWide && endsWide)) {
        pieces[0] = ` ${pieces[0]}`
        if (wasApart) apartIds.add(nextId)
      }
      // A queue that was empty lets its first word out at once, not two.
      if (shown === words.length) {
        releasedAt = Math.max(releasedAt, Date.now() - WORD_INTERVAL_MS)
      }
      words.push(...pieces.map((piece) => ({ id: nextId++, text: piece, speaker })))
      release()
      const surplus = shown - MAX_WORDS
      if (surplus > 0) {
        for (const { id } of words.slice(0, surplus)) apartIds.delete(id)
        words = words.slice(surplus)
        shown -= surplus
      }
    },
    separate(isReader = false) {
      apart.add(isReader)
    },
    retract(length, isReader = false) {
      const before = shown
      let left = length
      for (let index = words.length - 1; index >= 0 && left > 0; index--) {
        const word = words[index]!
        if (isReaders(word.speaker) !== isReader) continue
        words.splice(index, 1)
        if (index < shown) shown--
        const wasApart = apartIds.delete(word.id)
        const ownLength = word.text.length - (wasApart ? 1 : 0)
        if (ownLength > left) {
          // To the end, where its new id belongs and what replaces the rest comes.
          if (wasApart) apartIds.add(nextId)
          words.push({ ...word, id: nextId++, text: word.text.slice(0, -left) })
        }
        left -= ownLength
      }
      if (shown !== before) onChange()
    },
    clear() {
      clearTimeout(timer)
      words = []
      shown = 0
      apartIds.clear()
    },
  }
}

/** Part of a word that is written with spaces around it. */
const IN_WORD_PATTERN = new RegExp(`(?![${WIDE}])[\\p{L}\\p{N}'’-]`, "u")
const WORD_PATTERN = new RegExp(`[${WIDE}]|[^\\s${WIDE}]+`, "gu")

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

function sliceHeard({ text, speakers }: Heard, start: number, end?: number): Heard {
  return { text: text.slice(start, end), speakers: speakers.slice(start, end) }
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
export function createSpokenWords(queue: WordQueue, isReader = false) {
  /** The utterance as it is in the queue, and when each character of it got there. */
  let said: Heard = { text: "", speakers: [] }
  let saidAt: number[] = []

  const isInsideWord = (index: number) =>
    IN_WORD_PATTERN.test(said.text[index - 1] ?? "") && IN_WORD_PATTERN.test(said.text[index] ?? "")

  const append = ({ text, speakers }: Heard) => {
    for (let from = 0, to = 0; from < text.length; from = to) {
      while (to < text.length && speakers[to] === speakers[from]) to++
      queue.append(text.slice(from, to), speakers[from])
    }
  }

  const hear = (next: Heard) => {
    const now = Date.now()
    const firstNew = saidAt.findIndex((at) => now - at < CORRECTABLE_MS)
    let settled = firstNew < 0 ? said.text.length : firstNew
    // A space goes with the word after it, or it would be left as a word of its own.
    if (said.text[settled - 1] === " ") settled--
    let rest = sliceHeard(next, settled)
    if (getCommonLength(said, next) < settled) {
      // What is there stays, and the rest goes on after it.
      while (isInsideWord(settled)) settled++
      rest = sliceHeard(next, getSaidLength(said.text.slice(0, settled), next.text))
    }

    let kept = settled + getCommonLength(sliceHeard(said, settled), rest)
    if (kept > settled && kept < said.text.length && said.text[kept - 1] === " ") kept--
    if (kept < said.text.length) {
      queue.retract(said.text.length - kept, isReader)
      // Taken back to its start, it is still apart from the utterance before.
      if (kept === 0) queue.separate(isReader)
    }
    append(sliceHeard(rest, kept - settled))
    said = {
      text: said.text.slice(0, settled) + rest.text,
      speakers: [...said.speakers.slice(0, settled), ...rest.speakers],
    }
    saidAt = Array.from({ length: said.text.length }, (_, index) =>
      index < kept ? saidAt[index]! : now,
    )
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
      said = { text: "", speakers: [] }
      saidAt = []
      queue.separate(isReader)
    },
  }
}
