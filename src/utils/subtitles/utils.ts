import {
  LONGEST_CUE_CHARS_CJK,
  LONGEST_CUE_WORDS,
  MAX_CHARS_CJK,
  MAX_WORDS,
} from "@/utils/constants/subtitles"

const WHITESPACE_PATTERN = /\s+/

/** Scripts that put no space between words: their subtitle text joins with "". */
const LANGUAGES_WRITTEN_WITHOUT_SPACES = ["zh", "yue", "ja", "th", "lo", "km", "my"]

/**
 * Cue length is counted in characters for these, in words for the rest.
 * Korean counts in characters too, but it does put spaces between words.
 */
const LANGUAGES_COUNTED_IN_CHARACTERS = [...LANGUAGES_WRITTEN_WITHOUT_SPACES, "ko"]

function matchesLanguage(lang: string | undefined, languages: string[]): boolean {
  if (!lang) return false
  return languages.some((l) => lang.startsWith(l))
}

export function isCJKLanguage(lang?: string): boolean {
  return matchesLanguage(lang, LANGUAGES_COUNTED_IN_CHARACTERS)
}

/** What goes between two pieces of subtitle text when they are joined. */
export function getWordSeparator(lang?: string): "" | " " {
  return matchesLanguage(lang, LANGUAGES_WRITTEN_WITHOUT_SPACES) ? "" : " "
}

export function getTextLength(text: string, isCJK: boolean): number {
  if (isCJK) {
    return text.length
  }
  return text.split(WHITESPACE_PATTERN).filter(Boolean).length
}

export function getMaxLength(isCJK: boolean): number {
  if (isCJK) {
    return MAX_CHARS_CJK
  }
  return MAX_WORDS
}

export function getLongestCueLength(isCJK: boolean): number {
  return isCJK ? LONGEST_CUE_CHARS_CJK : LONGEST_CUE_WORDS
}
