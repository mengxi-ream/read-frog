import { truncateText } from "@/utils/truncate-text"

/**
 * Tokens are estimated in thirds of one: three thirds a CJK character, one a
 * character of anything else. Whole thirds, so that a text cut to a number of
 * tokens (`lengthWithinTokens`) never estimates above that number.
 */
const THIRDS_PER_CJK_CHAR = 3

/** CJK punctuation, kana and ideographs; Hangul syllables; compatibility ideographs; full-width forms. */
function isCjk(code: number): boolean {
  return (
    (code >= 0x3000 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xffef)
  )
}

function thirdsAt(text: string, index: number): number {
  return isCjk(text.charCodeAt(index)) ? THIRDS_PER_CJK_CHAR : 1
}

/**
 * About how many tokens a text takes: one a CJK character, one per three
 * characters of anything else. That is close to how Claude counts, and Claude
 * counts the most. Measured on encyclopedia articles: Claude Haiku 5.5 takes a
 * token per 3.0 characters of English and 1.0 to 1.3 tokens a Chinese, Japanese
 * or Korean character; GPT-6 Luna and Gemini 3.8 Flash take a token per 4.7
 * characters of English and 0.6 to 1.0 tokens a CJK character.
 */
export function estimateTokens(text: string): number {
  let thirds = 0
  for (let index = 0; index < text.length; index++) thirds += thirdsAt(text, index)
  return Math.ceil(thirds / 3)
}

/**
 * How many characters from the start of `text` come to at most `maxTokens`, or
 * from its end with `fromEnd`. The length can fall inside a character that
 * takes two UTF-16 units: cut with `truncateText` or `sliceTextFrom`.
 */
export function lengthWithinTokens(
  text: string,
  maxTokens: number,
  options: { fromEnd?: boolean } = {},
): number {
  const budget = Math.max(0, maxTokens) * 3
  let thirds = 0
  for (let length = 0; length < text.length; length++) {
    thirds += thirdsAt(text, options.fromEnd ? text.length - 1 - length : length)
    if (thirds > budget) return length
  }
  return text.length
}

/** The start of `text`, as much as comes to at most `maxTokens`. */
export function truncateToTokens(text: string, maxTokens: number): string {
  return truncateText(text, lengthWithinTokens(text, maxTokens))
}
