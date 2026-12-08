import type { LanguageTag } from "@read-frog/definitions"
import type { ReadAloudLanguageSource } from "@/types/analytics"
import { resolveLanguage } from "@read-frog/definitions"
import { francAll } from "franc"
import { detectLanguageWithSource } from "@/utils/content/language"

// Which language a selection is read aloud in: by the selection toolbar and
// its key, the selection popovers, the context menu, and the cards of AI
// actions (which first tell the answer's text from the selection's, see
// resolveCardTextLanguage). Each takes the first of these that gives a
// language, and analytics reports which:
//   - "context": a language the caller names (a layout's `data-speak-lang`,
//     a translation's target);
//   - "picked": the user's pick in a "Read aloud in" menu;
//   - "context": where the text came from (its subtitle track, its
//     paragraph when basic detection names one, its page), when that
//     language's script can write the text;
//   - "detected": LLM detection when the user turned it on, else basic
//     detection from 200 characters;
//   - "fallback": the default voice.
// The Translation Hub reads in its source language when that language's script
// can write the text, and otherwise (Auto included) detects it as it always has.
// Detecting the few letters being read is what read short words in the wrong
// language: franc gives up under 10 characters and reads 60% of long English
// words as another language (#4405, #4426).

// Shorter text gets no language from basic detection: its guess would choose
// the voice, and the page's language or the default voice is safer. Cut from
// Wikipedia at 30 characters, franc named the wrong language for 26% of
// English and 36% over 18 languages; at 100 for 3% and 9%; at 200 for none of
// 423 English cuts and 3%. Short lines do worse: "Release notes for version
// 2.3.1 here" is Danish to it.
export const READ_ALOUD_DETECTION_MIN_LENGTH = 200

// Choosing between two given languages, franc errs far less: for 4.5% of
// Wikipedia cuts at 30 characters, English against each of 17 others.
const TWO_WAY_DETECTION_MIN_LENGTH = 30

export interface ReadAloudLanguage {
  /** Null reads in the default voice. */
  language: LanguageTag | null
  source: ReadAloudLanguageSource
}

/** What is known about where a text was read from. */
export interface ReadAloudOrigin {
  /** The language the text is known to be in, such as its subtitle track's. */
  language?: LanguageTag | null
  /** The text around it: its paragraph, or its subtitle line. */
  paragraph?: string | null
  /**
   * The page's language. Left out for text on the page on screen, which gets
   * the language detected for it; null for text from elsewhere, such as a
   * book in the ebook reader or a video's subtitles.
   */
  pageLanguage?: LanguageTag | null
}

/** A selection to read aloud: the text whose language is the selection's. */
export interface ReadAloudSource {
  /**
   * Which selection this is. A language picked in a menu is the language of the
   * selection with this key, until a new selection (a new key) replaces it.
   */
  key: string
  text: string
  origin: ReadAloudOrigin
}

// The script codes CLDR gives Chinese, Japanese and Korean are not Unicode
// script values (`\p{scx=Jpan}` throws), so each is read as the scripts it
// writes with. Without these, those languages would fit any text.
const MIXED_SCRIPTS: Readonly<Record<string, readonly string[]>> = {
  Hans: ["Hani"],
  Hant: ["Hani"],
  Jpan: ["Hani", "Hira", "Kana"],
  Kore: ["Hang", "Hani"],
}

const LETTER = /\p{L}/u
const MARK = /\p{M}/u
// Letters shared by every script (modifier apostrophes, the Japanese long-vowel mark).
const SHARED_LETTER = /[\p{sc=Zyyy}\p{sc=Zinh}]/u
const LATIN_LETTER = /\p{scx=Latn}/u
// Each of these letters counts as a word: Han, kana and Hangul characters, and
// the letters of scripts that don't space their words.
const WORD_LETTER =
  /[\p{scx=Hani}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}\p{scx=Thai}\p{scx=Laoo}\p{scx=Khmr}\p{scx=Mymr}]/u

const scriptPatterns = new Map<LanguageTag, RegExp[] | null>()

/**
 * A pattern for each script `language` writes in; null when that isn't known.
 * Only the script CLDR finds likeliest: a tag holds no script (a page's
 * `sr-Latn` is `sr`), and second scripts would have Uzbek and Azerbaijani
 * pages claim Russian text, and Serbian ones English.
 */
function getScriptPatterns(language: LanguageTag): RegExp[] | null {
  let patterns = scriptPatterns.get(language)
  if (patterns === undefined) {
    patterns = null
    try {
      const script = new Intl.Locale(language).maximize().script
      if (script) {
        const scripts = MIXED_SCRIPTS[script] ?? [script]
        patterns = scripts.map((name) => new RegExp(`\\p{scx=${name}}`, "u"))
      }
    } catch {
      patterns = null
    }
    scriptPatterns.set(language, patterns)
  }
  return patterns
}

/**
 * The letters that tell a text's script: the Latin ones when most of its words
 * are Latin, else the others. So brand names and code don't make a Chinese
 * text English ("我用iPhone拍照"), nor does a Chinese word make an English
 * text Chinese ("The word 你好 means hello"). A tie goes to the others.
 */
function getScriptLetters(text: string): string[] {
  const latin: string[] = []
  const others: string[] = []
  let latinWords = 0
  let otherWords = 0
  let word: "latin" | "other" | null = null
  for (const char of text) {
    if (!LETTER.test(char)) {
      // A combining mark is part of its letter's word; anything else ends it.
      if (!MARK.test(char)) word = null
      continue
    }
    // A letter every script shares tells none, and the word goes on.
    if (SHARED_LETTER.test(char)) continue
    if (LATIN_LETTER.test(char)) {
      latin.push(char)
      if (word !== "latin") latinWords += 1
      word = "latin"
    } else {
      others.push(char)
      const isWord = WORD_LETTER.test(char)
      if (isWord || word !== "other") otherWords += 1
      word = isWord ? null : "other"
    }
  }
  return latinWords > otherWords || others.length === 0 ? latin : others
}

/** Whether `language`'s script can write `text`. A text with no letters fits every language. */
export function canWriteText(language: LanguageTag, text: string): boolean {
  const patterns = getScriptPatterns(language)
  if (!patterns) return true
  return getScriptLetters(text).every((char) => patterns.some((pattern) => pattern.test(char)))
}

/**
 * Whether `text` has letters in one of `target`'s scripts that `sample` has
 * none in and `language`, when known, doesn't write, counting the letters
 * getScriptLetters counts.
 */
function hasScriptNotIn(
  target: LanguageTag,
  text: string,
  sample: string,
  language: LanguageTag | null,
): boolean {
  const ownPatterns = language === null ? [] : getScriptPatterns(language)
  if (!ownPatterns) return false
  const letters = getScriptLetters(text)
  const sampleLetters = getScriptLetters(sample)
  return (getScriptPatterns(target) ?? []).some(
    (pattern) =>
      !sampleLetters.some((char) => pattern.test(char)) &&
      letters.some((char) => pattern.test(char) && !ownPatterns.some((own) => own.test(char))),
  )
}

function isSameLanguage(a: LanguageTag, b: LanguageTag) {
  return new Intl.Locale(a).language === new Intl.Locale(b).language
}

function rankFrancLanguages(text: string): LanguageTag[] {
  const ranked: LanguageTag[] = []
  // franc answers in ISO 639-3 (`cmn`, `nld`).
  for (const [code] of francAll(text)) {
    const language = resolveLanguage(code)
    if (language && !ranked.includes(language)) ranked.push(language)
  }
  return ranked
}

/**
 * The languages basic detection finds in `text`, likeliest first; none under
 * 200 characters.
 */
export function rankBasicLanguages(text: string): LanguageTag[] {
  const trimmed = text.trim()
  return trimmed.length < READ_ALOUD_DETECTION_MIN_LENGTH ? [] : rankFrancLanguages(trimmed)
}

/**
 * Basic detection from 200 characters. With `among`, the likeliest of those
 * languages, as given, from 30 characters: franc tells neither scripts nor
 * regions apart, so its `zh-Hans` stands for `zh-Hant` and its `pt-BR` for
 * `pt-PT`.
 */
export function detectBasicLanguage(
  text: string,
  among?: readonly LanguageTag[],
): LanguageTag | null {
  if (!among) return rankBasicLanguages(text)[0] ?? null
  const trimmed = text.trim()
  if (trimmed.length < TWO_WAY_DETECTION_MIN_LENGTH) return null
  for (const language of rankFrancLanguages(trimmed)) {
    const match = among.find((candidate) => isSameLanguage(candidate, language))
    if (match) return match
  }
  return null
}

/** The first language known from where the text came from whose script can write it. */
export function getContextLanguage(text: string, origin: ReadAloudOrigin): LanguageTag | null {
  const candidates = [
    () => origin.language,
    () => (origin.paragraph ? detectBasicLanguage(origin.paragraph) : null),
    () => origin.pageLanguage,
  ]
  for (const candidate of candidates) {
    const language = candidate()
    if (language && canWriteText(language, text)) return language
  }
  return null
}

async function detectTextLanguage(text: string, enableLLM: boolean): Promise<LanguageTag | null> {
  if (enableLLM) {
    const result = await detectLanguageWithSource(text, {
      minLength: 0,
      enableLLM: true,
      llmFallbackToastContext: "speak",
    })
    // When the LLM fails this falls back to franc at any length; only its own
    // answer counts here, and basic detection keeps its floor.
    if (result.source === "llm" && result.code !== "und") return result.code
  }
  return detectBasicLanguage(text)
}

export async function resolveReadAloudLanguage(
  text: string,
  {
    picked,
    origin = {},
    enableLLM,
  }: { picked?: LanguageTag | null; origin?: ReadAloudOrigin; enableLLM: boolean },
): Promise<ReadAloudLanguage> {
  if (picked) return { language: picked, source: "picked" }
  const context = getContextLanguage(text, origin)
  if (context) return { language: context, source: "context" }
  // Only here, after context found nothing, can LLM detection cost a request.
  const detected = await detectTextLanguage(text, enableLLM)
  if (detected) return { language: detected, source: "detected" }
  return { language: null, source: "fallback" }
}

/**
 * The language of a text on an AI action's card that the layout names no
 * language for. A card holds two languages, the selection's (`selection`, the
 * language of `selectionText`) and the answer's (`target`): the one whose
 * script can write the text reads it. The selection's language is taken to
 * write the scripts of the selected text too, as one picked for its second
 * script does (Serbian for "hvala"), and an unknown one only those: text with
 * letters in one of the target's scripts that it doesn't write is the
 * answer's. When both can write the text, two-way detection decides from 30
 * characters, and shorter text is the selection's; with the selection's
 * language unknown, the text goes to the target only as the likeliest language
 * detected. The card's texts are never detected joined: a Dutch term with an
 * English definition reads as Scots (`sco`).
 */
export function resolveCardTextLanguage(
  text: string,
  selectionText: string,
  selection: ReadAloudLanguage,
  target: LanguageTag,
): ReadAloudLanguage {
  if (!canWriteText(target, text)) return selection
  const selectionLanguage = selection.language
  if (hasScriptNotIn(target, text, selectionText, selectionLanguage)) {
    return { language: target, source: "context" }
  }
  if (selectionLanguage === null) {
    const likeliest = detectBasicLanguage(text)
    return likeliest && isSameLanguage(likeliest, target)
      ? { language: target, source: "detected" }
      : selection
  }
  if (selectionLanguage === target) return selection
  const detected = detectBasicLanguage(text, [selectionLanguage, target])
  return detected ? { language: detected, source: "detected" } : selection
}
