const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff

/**
 * `text.slice(0, maxLength)`, except that it never cuts a character in half.
 *
 * `slice` counts UTF-16 units, and an emoji (any character past U+FFFF) takes
 * two. A cut between them keeps only the first, which `JSON.stringify` writes
 * as `\ud83d`, and Anthropic rejects such a request body as invalid JSON. When
 * the cut lands inside a pair, this drops the first half too, so the result is
 * one unit shorter. Every other cut is exactly `slice`'s.
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  const end = Math.max(0, maxLength)
  const splitsPair =
    isHighSurrogate(text.charCodeAt(end - 1)) && isLowSurrogate(text.charCodeAt(end))
  return text.slice(0, splitsPair ? end - 1 : end)
}

/**
 * `text.slice(start)` with `start` counted from the beginning, except that it
 * never begins in the middle of a character. A cut inside a pair would keep
 * its second half alone, which is refused as the first half alone is, so this
 * drops that half too: the result is one unit shorter.
 */
export function sliceTextFrom(text: string, start: number): string {
  const from = Math.max(0, start)
  const splitsPair =
    isHighSurrogate(text.charCodeAt(from - 1)) && isLowSurrogate(text.charCodeAt(from))
  return text.slice(splitsPair ? from + 1 : from)
}
