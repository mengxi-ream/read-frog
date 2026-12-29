/** How much of the sentence shows on each side of the word, in characters. */
const SIDE_MAX = 60

/** Chinese and Japanese characters are about twice as wide: half as many show. */
function isWide(lang: string | undefined): boolean {
  return /^(?:ja|zh)(?:-|$)/i.test(lang ?? "")
}

/**
 * The sentence breaks of `lang`, or of the browser's own language where `lang`
 * is none or not one `Intl` knows: a page's `lang` attribute can be anything.
 */
function sentenceSegmenter(lang: string | undefined): Intl.Segmenter {
  try {
    return new Intl.Segmenter(lang, { granularity: "sentence" })
  } catch {
    return new Intl.Segmenter(undefined, { granularity: "sentence" })
  }
}

function sentenceAt(
  text: string,
  index: number,
  lang: string | undefined,
): { start: number; end: number } {
  // Firefox only grew Intl.Segmenter in 125: before it, the paragraph stands for the sentence.
  if (typeof Intl.Segmenter !== "function") return { start: 0, end: text.length }
  const sentence = sentenceSegmenter(lang)
    // A line break ends a sentence for the segmenter, and a page's source breaks its lines
    // anywhere: each is read as a space, which keeps every index where it was.
    .segment(text.replace(/\s/gu, " "))
    .containing(index)
  if (!sentence) return { start: 0, end: text.length }
  return { start: sentence.index, end: sentence.index + sentence.segment.length }
}

/** The last `max` characters of `text`, from a space on where one is near, after an ellipsis. */
function endOf(text: string, max: number): string {
  const characters = Array.from(text)
  if (characters.length <= max) return text
  const kept = characters.slice(-max).join("")
  const space = kept.indexOf(" ")
  return `…${space !== -1 && space < kept.length / 2 ? kept.slice(space + 1) : kept}`
}

/** The first `max` characters of `text`, up to a space where one is near, before an ellipsis. */
function startOf(text: string, max: number): string {
  const characters = Array.from(text)
  if (characters.length <= max) return text
  const kept = characters.slice(0, max).join("")
  const space = kept.lastIndexOf(" ")
  return `${space > kept.length / 2 ? kept.slice(0, space) : kept}…`
}

/**
 * The sentence the word at `start` to `end` of `text` is in, as what comes
 * before the word and what comes after: no more of each than fits a small
 * card, or `sideMax` characters, half that in Chinese and Japanese, with an
 * ellipsis where some was left out.
 */
export function sentenceAround(
  text: string,
  start: number,
  end: number,
  lang: string | undefined,
  sideMax = SIDE_MAX,
): { before: string; after: string } {
  const sentence = sentenceAt(text, start, lang)
  const max = isWide(lang) ? Math.round(sideMax / 2) : sideMax
  const before = text.slice(sentence.start, start).replace(/\s+/gu, " ").trimStart()
  const after = text.slice(end, sentence.end).replace(/\s+/gu, " ").trimEnd()
  return { before: endOf(before, max), after: startOf(after, max) }
}

/** The same sentence whole, the word in it, as one line. */
export function sentenceWith(
  text: string,
  start: number,
  end: number,
  lang: string | undefined,
  sideMax: number,
): string {
  const { before, after } = sentenceAround(text, start, end, lang, sideMax)
  return `${before}${text.slice(start, end).replace(/\s+/gu, " ")}${after}`
}
