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
const UNSPACED_SCRIPT_PATTERN =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/u
const LETTER_OR_NUMBER_PATTERN = /[\p{L}\p{N}]/u
const OPENING_PUNCTUATION_PATTERN = /^[\p{Ps}\p{Pi}]/u

/**
 * The pieces a line may be cut between: words, each with the spaces and closing punctuation after
 * it and the opening punctuation before it. Joined, they are the trimmed text again.
 */
export function splitIntoWords(text: string, locale?: string): string[] {
  return (text.trim().match(RUN_PATTERN) ?? []).flatMap((run) => {
    if (!UNSPACED_SCRIPT_PATTERN.test(run)) return [run]

    const words: string[] = []
    for (const token of segmentWords(run, locale)) {
      const previous = words.at(-1)
      const joinsPrevious =
        previous !== undefined &&
        (!LETTER_OR_NUMBER_PATTERN.test(previous) ||
          (!token.isWord && !OPENING_PUNCTUATION_PATTERN.test(token.text)))
      if (joinsPrevious) {
        words[words.length - 1] = previous + token.text
      } else {
        words.push(token.text)
      }
    }
    return words
  })
}
