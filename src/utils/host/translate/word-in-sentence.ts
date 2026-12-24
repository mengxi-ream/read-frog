import { isWordOrShortPhrase } from "@/utils/prompts/selection-context"

// A machine translator gives a word on its own its commonest sense: "suit" is 西装 in every
// sentence. Given the sentence with the word in quotes, it translates the word as it stands
// there, and the quotes in the answer tell which part of it that is. On 400 words of exam
// papers, that took Microsoft from 264 meanings like an editor's to 321, and Google from 262
// to 315.

/** Every language's double quotes: the translator puts in those of its target. */
const DOUBLE_QUOTES = /[“”„‟«»「」『』《》〝〞〟＂"]/gu
/** Korean's, which are other languages' apostrophes too. */
const SINGLE_QUOTES = /['‘’]/gu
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
  if (!isWordOrShortPhrase(word) || word.search(DOUBLE_QUOTES) !== -1) return null
  if (!WORD_CHARACTER.test(before + after)) return null
  const flat = (text: string) => text.replace(/\s+/gu, " ").replace(DOUBLE_QUOTES, "")
  return `${flat(before).trimStart()}“${flat(word)}”${flat(after).trimEnd()}\n${flat(word)}`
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
  return readQuoted(answer.slice(0, Math.max(lineBreak, 0))) ?? answer.slice(lineBreak + 1).trim()
}
