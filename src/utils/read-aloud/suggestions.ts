import type { LanguageTag } from "@read-frog/definitions"
import type { ReadAloudOrigin } from "./language"
import { canWriteText, detectBasicLanguage, rankBasicLanguages } from "./language"

export const READ_ALOUD_SUGGESTION_LIMIT = 3

/** What the "Read aloud in" menu suggests from, all of it on this device. */
export interface ReadAloudSuggestionSources {
  /** Picked in the menu, newest first. */
  recentPicks: readonly LanguageTag[]
  origin: ReadAloudOrigin
  /** The languages of recently opened pages, oldest first. */
  recentPageLanguages: readonly LanguageTag[]
  targetLanguage: LanguageTag
  sourceLanguage: LanguageTag | "auto"
  interfaceLanguage: LanguageTag | null
}

/** The most frequent first; between equals, the most recent. */
export function rankByFrequency(languages: readonly LanguageTag[]): LanguageTag[] {
  const counts = new Map<LanguageTag, number>()
  for (const language of languages.toReversed()) {
    counts.set(language, (counts.get(language) ?? 0) + 1)
  }
  // A Map keeps the order of first insertion: newest first.
  return [...counts.keys()].toSorted((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))
}

function* listCandidates(text: string, sources: ReadAloudSuggestionSources) {
  yield* sources.recentPicks
  // Around the text.
  yield sources.origin.language
  if (sources.origin.paragraph) yield detectBasicLanguage(sources.origin.paragraph)
  yield sources.origin.pageLanguage
  // The reader's own.
  yield* rankByFrequency(sources.recentPageLanguages)
  yield sources.targetLanguage
  if (sources.sourceLanguage !== "auto") yield sources.sourceLanguage
  yield sources.interfaceLanguage
  // Not the languages whose voice differs from today's default: a config saved
  // before June 2026 holds the defaults of then for every language (#1711).

  // The detector's other answers. Not for short text: for single words its
  // top three hold the right language only 32% of the time.
  yield* rankBasicLanguages(text)
}

/**
 * Up to three languages to offer under Auto in the "Read aloud in" menu, each
 * once: none that Auto already reads in (`auto`), and none whose script cannot
 * write the text. The language picked for the selection leads, so the menu
 * always shows what is chosen.
 */
export function getReadAloudSuggestions(
  text: string,
  { auto, picked }: { auto: LanguageTag | null; picked: LanguageTag | null },
  sources: ReadAloudSuggestionSources,
): LanguageTag[] {
  const suggestions: LanguageTag[] = picked ? [picked] : []
  for (const language of listCandidates(text, sources)) {
    if (
      !language ||
      language === auto ||
      suggestions.includes(language) ||
      !canWriteText(language, text)
    ) {
      continue
    }
    suggestions.push(language)
    if (suggestions.length === READ_ALOUD_SUGGESTION_LIMIT) break
  }
  return suggestions
}
