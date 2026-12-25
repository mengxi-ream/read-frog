import { isWordOrShortPhrase } from "@/utils/prompts/selection-context"

// A machine translator gives a word on its own its commonest sense: "suit" is 西装 in every
// sentence. Given the sentence with the word in quotes, it translates the word as it stands
// there, and the quotes in the answer tell which part of it that is. On 400 words of exam
// papers, that took Microsoft from 264 meanings like an editor's to 323, and Google from 262
// to 318.

/** Every language's double quotes: the translator puts in those of its target. */
const DOUBLE_QUOTES = /[“”„‟«»「」〝〞〟＂"]/gu
/** Chinese, Japanese and Korean put them around a title that has no quotes in other languages. */
const TITLE_MARKS = /[《》『』]/gu
/** Korean's, which are other languages' apostrophes too. */
const SINGLE_QUOTES = /['‘’]/gu
/** Not apostrophes: the first has no letter before it, and the second none after it. */
const SINGLE_QUOTED = /(?<![\p{L}\p{N}])['‘](?=\S)(.*?\S)['’](?![\p{L}\p{N}])/gu
/** In a word's translation there is none: the quotes were not the word's. */
const CLAUSE_MARK = /[,，、.。;；:：!！?？‘’؛،]/u
const WORD_CHARACTER = /[\p{L}\p{N}]/u

export interface SentenceAround {
  before: string
  after: string
}

/**
 * What to translate for `word` in its sentence: the sentence, the word in quotes in it, and on a
 * second line the word alone, for when the answer has lost the quotes. Null for text that is no
 * word or short phrase, or has nothing around it. The sentence's own quotes are left out, so that
 * the word's are the only ones.
 */
export function putWordInSentence(word: string, { before, after }: SentenceAround): string | null {
  const unquoted = (text: string) => text.replace(DOUBLE_QUOTES, "").replace(TITLE_MARKS, "")
  if (!isWordOrShortPhrase(word) || unquoted(word) !== word) return null
  if (!WORD_CHARACTER.test(before + after)) return null
  const sentence = `${unquoted(before)}“${word}”${unquoted(after)}`.replace(/\s+/gu, " ").trim()
  return `${sentence.replace(SINGLE_QUOTED, "$1")}\n${word.replace(/\s+/gu, " ")}`
}

function countWords(text: string): number {
  const segments = new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)
  return [...segments].filter(({ isWordLike }) => isWordLike).length
}

/**
 * Whether the quotes are around more than the word, as where the translator lost them and put its
 * own around what someone says. So it was in 36 of 2,000 answers in seven languages, and in all
 * but one of those the word alone was as good or better.
 */
function isMoreThanWord(quoted: string, alone: string): boolean {
  const words = countWords(quoted)
  return (
    words > countWords(alone) + 3 ||
    (words > 2 && quoted.toLowerCase().includes(alone.toLowerCase()))
  )
}

function readQuoted(sentence: string): string | null {
  let parts = sentence.split(DOUBLE_QUOTES)
  if (parts.length === 1) {
    parts = sentence.split(SINGLE_QUOTES)
    if (/[\p{L}\p{N}]$/u.test(parts[0]!)) return null
  }
  const quoted = parts.length === 3 ? parts[1]!.trim() : ""
  return WORD_CHARACTER.test(quoted) && !CLAUSE_MARK.test(quoted) ? quoted : null
}

/** The word's translation, from the answer to what `putWordInSentence` made. */
export function takeWordFromSentence(answer: string): string {
  const lineBreak = answer.lastIndexOf("\n")
  const alone = answer.slice(lineBreak + 1).trim()
  const quoted = readQuoted(answer.slice(0, Math.max(lineBreak, 0)))
  return quoted && !(alone && isMoreThanWord(quoted, alone)) ? quoted : alone
}
