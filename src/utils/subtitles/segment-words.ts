interface WordToken {
  text: string
  isWord: boolean
}

const segmenters = new Map<string | undefined, Intl.Segmenter>()

function createSegmenter(locale: string | undefined) {
  try {
    return new Intl.Segmenter(locale, { granularity: "word" })
  } catch {
    return new Intl.Segmenter(undefined, { granularity: "word" })
  }
}

function getSegmenter(locale: string | undefined) {
  let segmenter = segmenters.get(locale)
  if (!segmenter) {
    segmenter = createSegmenter(locale)
    segmenters.set(locale, segmenter)
  }
  return segmenter
}

export function segmentWords(text: string, locale?: string): WordToken[] {
  return Array.from(getSegmenter(locale).segment(text), (segment) => ({
    text: segment.segment,
    isWord: segment.isWordLike === true,
  }))
}

const RUN_PATTERN = /\S+\s*/g
const SOUTHEAST_ASIAN_SCRIPTS = "\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}"
const UNSPACED_SCRIPTS = `\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}${SOUTHEAST_ASIAN_SCRIPTS}`
/** `Intl.Segmenter` takes an English word or a number as one with letters of these it touches. */
const SCRIPT_STRETCH_PATTERN = new RegExp(
  `[${SOUTHEAST_ASIAN_SCRIPTS}]+|[^${SOUTHEAST_ASIAN_SCRIPTS}]+`,
  "gu",
)
const UNSPACED_PATTERN = new RegExp(`[${UNSPACED_SCRIPTS}]`, "u")
const STARTS_UNSPACED_PATTERN = new RegExp(`^[${UNSPACED_SCRIPTS}]`, "u")
const ENDS_UNSPACED_PATTERN = new RegExp(`[${UNSPACED_SCRIPTS}]$`, "u")
const UNSPACED_LETTERS_PATTERN = new RegExp(`[${UNSPACED_SCRIPTS}]`, "gu")
const LETTERS_PATTERN = /\p{L}/gu
const LETTER_OR_NUMBER_PATTERN = /[\p{L}\p{N}]/u
const OPENING_PUNCTUATION_PATTERN = /^[\p{Ps}\p{Pi}]/u

/**
 * The pieces a line may be cut between: words, each with the spaces and closing punctuation after
 * it and the opening punctuation before it. Joined, they are the trimmed text again.
 */
export function splitIntoWords(text: string): string[] {
  return (text.trim().match(RUN_PATTERN) ?? []).flatMap((run) => {
    if (!UNSPACED_PATTERN.test(run)) return [run]

    const words: string[] = []
    const stretches = run.match(SCRIPT_STRETCH_PATTERN) ?? []
    for (const { text: token } of stretches.flatMap((stretch) => segmentWords(stretch))) {
      const previous = words.at(-1)
      // Not `isWord`: Firefox does not call the last word before a space or a mark one.
      const joinsPrevious =
        previous !== undefined &&
        (!LETTER_OR_NUMBER_PATTERN.test(previous) ||
          (!LETTER_OR_NUMBER_PATTERN.test(token) && !OPENING_PUNCTUATION_PATTERN.test(token)))
      if (joinsPrevious) {
        words[words.length - 1] = previous + token
      } else {
        words.push(token)
      }
    }
    return words
  })
}

/** What goes between two trimmed texts that are joined, told from the letters that meet. */
export function getSeparatorBetween(before: string, after: string): "" | " " {
  return ENDS_UNSPACED_PATTERN.test(before) || STARTS_UNSPACED_PATTERN.test(after) ? "" : " "
}

/** Whether most letters of a text are of a script that puts no spaces between words. */
export function isWrittenWithoutSpaces(text: string): boolean {
  const unspaced = text.match(UNSPACED_LETTERS_PATTERN)?.length ?? 0
  return unspaced * 2 > (text.match(LETTERS_PATTERN)?.length ?? 0)
}
