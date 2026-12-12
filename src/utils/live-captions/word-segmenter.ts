import type { CaptionSegment, RecognizerEvent } from "./segmenter"

/**
 * A two-layer take on the recognizer stream: it tracks words rather than
 * characters, so a word the recognizer rewrites before it settles cannot
 * misalign the committed seam the way a character offset does. Words are
 * "committed" (locked, ready to translate for good) once they have held across
 * a few partials and a sentence closes or the stable tail grows too long; the
 * still-forming tail is handed back so its tentative translation can be shown
 * and refreshed without waiting for a final.
 */

/** Terminal punctuation (Latin and CJK) with any closing quote or bracket, at a word's end. */
const WORD_ENDS_SENTENCE = /[.!?。！？…]+["')\]»”’]*$/

export interface TwoLayerSnapshot {
  /** Every locked sentence so far, oldest first; text never changes once here. */
  committed: CaptionSegment[]
  /** Locked by the push that returned this snapshot. */
  newlyCommitted: CaptionSegment[]
  /** Stable words past the last commit: safe to translate as a tentative line. */
  translatable: string
  /** All words past the last commit, stable or not: the forming line to show. */
  forming: string
}

export interface TwoLayerSegmenterOptions {
  /** A word counts as stable only after this many consecutive partials agree on it. */
  stableAfter: number
  /** Force a commit once the stable, uncommitted tail passes this many characters. */
  maxCommitChars: number
}

function tokenize(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean)
}

/** Length of the longest word-prefix every one of `rows` shares. */
function commonPrefixLength(rows: string[][]): number {
  if (rows.length === 0) return 0
  const shortest = Math.min(...rows.map((row) => row.length))
  let length = 0
  while (length < shortest && rows.every((row) => row[length] === rows[0]![length])) length++
  return length
}

/** How many leading words of `words` fit under `maxChars`, but always at least one. */
function wordsUnderLimit(words: string[], maxChars: number): number {
  let count = 0
  let length = 0
  for (const word of words) {
    length += (count === 0 ? 0 : 1) + word.length
    if (length > maxChars && count > 0) break
    count++
  }
  return Math.max(1, count)
}

/**
 * Follows one recognizer's events word by word. A new utterance begins after
 * every final. Partials for the current utterance grow from its start; a word
 * is stable once `stableAfter` partials in a row agree on it, and only stable
 * words are ever committed, so a word the recognizer later rewrites is never
 * locked in its wrong form.
 */
export function createTwoLayerSegmenter({ stableAfter, maxCommitChars }: TwoLayerSegmenterOptions) {
  const committed: CaptionSegment[] = []
  let nextId = 0
  let history: string[][] = []
  let committedWords = 0

  const beginUtterance = () => {
    history = []
    committedWords = 0
  }

  const stableLength = (words: string[]): number => {
    if (history.length < stableAfter) return Math.min(committedWords, words.length)
    const recent = history.slice(-stableAfter)
    return Math.max(Math.min(committedWords, words.length), commonPrefixLength(recent))
  }

  /** Commits whole sentences out of the stable, uncommitted span, then force-cuts a long remainder. */
  const commitStable = (words: string[], stableLen: number): CaptionSegment[] => {
    const newlyCommitted: CaptionSegment[] = []
    const push = (count: number) => {
      const text = words.slice(committedWords, committedWords + count).join(" ")
      const segment = { id: nextId++, text }
      committed.push(segment)
      newlyCommitted.push(segment)
      committedWords += count
    }

    let run = 0
    for (let i = committedWords; i < stableLen; i++) {
      run++
      if (WORD_ENDS_SENTENCE.test(words[i]!)) {
        push(run)
        run = 0
      }
    }
    while (words.slice(committedWords, stableLen).join(" ").length > maxCommitChars) {
      push(wordsUnderLimit(words.slice(committedWords, stableLen), maxCommitChars))
    }
    return newlyCommitted
  }

  const snapshot = (words: string[], newlyCommitted: CaptionSegment[]): TwoLayerSnapshot => ({
    committed: [...committed],
    newlyCommitted,
    translatable: words.slice(committedWords, stableLength(words)).join(" "),
    forming: words.slice(committedWords).join(" "),
  })

  return {
    push(event: RecognizerEvent): TwoLayerSnapshot {
      const words = tokenize(event.text)
      if (event.kind === "final") {
        const newlyCommitted = commitStable(words, words.length)
        if (committedWords < words.length) {
          const text = words.slice(committedWords).join(" ")
          const segment = { id: nextId++, text }
          committed.push(segment)
          newlyCommitted.push(segment)
        }
        beginUtterance()
        return { committed: [...committed], newlyCommitted, translatable: "", forming: "" }
      }

      history.push(words)
      if (history.length > stableAfter) history.shift()
      const newlyCommitted = commitStable(words, stableLength(words))
      return snapshot(words, newlyCommitted)
    },
  }
}
