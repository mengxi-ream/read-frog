/** How much of the sentence shows on each side of the word, in characters. */
const SIDE_MAX = 60
/** Chinese and Japanese characters are about twice as wide. */
const SIDE_MAX_WIDE = 30

function sentenceAt(text: string, index: number, lang: string): { start: number; end: number } {
  // Firefox only grew Intl.Segmenter in 125: before it, the paragraph stands for the sentence.
  if (typeof Intl.Segmenter !== "function") return { start: 0, end: text.length }
  const sentence = new Intl.Segmenter(lang, { granularity: "sentence" })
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
 * card, with an ellipsis where some was left out.
 */
export function sentenceAround(
  text: string,
  start: number,
  end: number,
  lang: string,
): { before: string; after: string } {
  const sentence = sentenceAt(text, start, lang)
  const max = lang === "ja" || lang.startsWith("zh") ? SIDE_MAX_WIDE : SIDE_MAX
  const before = text.slice(sentence.start, start).replace(/\s+/gu, " ").trimStart()
  const after = text.slice(end, sentence.end).replace(/\s+/gu, " ").trimEnd()
  return { before: endOf(before, max), after: startOf(after, max) }
}
