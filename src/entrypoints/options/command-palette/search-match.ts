import type { SearchItem } from "./search-items"
import { getUiLocale, i18n, translateIn } from "@/utils/i18n"

/**
 * How well a search item matches what was typed: 0 hides it. Its English words count in every
 * interface language, since people often type the English name of a setting they are after.
 */
export function scoreSearchItem(item: SearchItem, query: string): number {
  const score = scoreSearchText(
    textOf(item, (key) => i18n.t(key as never)),
    query,
  )
  if (getUiLocale() === "en") return score
  const englishScore = scoreSearchText(
    textOf(item, (key) => translateIn("en", key as never)),
    query,
  )
  return Math.max(score, englishScore)
}

function textOf(item: SearchItem, translate: (key: string) => string): SearchText {
  return {
    title: translate(item.titleKey),
    places: [item.pageKey, item.sectionKey].filter((key) => key !== undefined).map(translate),
    description: item.descriptionKey && translate(item.descriptionKey),
  }
}

/** The words a settings search result is found by, already translated. */
export interface SearchText {
  title: string
  /** The page and section the setting sits on. */
  places: string[]
  description?: string
}

/**
 * How well a setting matches what was typed, higher first; 0 hides it. The typed text is looked
 * for whole, first in the setting's title (as the title, at its start, then anywhere), then in
 * its page or section names, then in its description. A setting that has none of that but every
 * typed word somewhere still shows, last.
 *
 * Only the text as typed is matched, never letters scattered through it: a long description holds
 * the letters of nearly any word in order, so a fuzzy match brought up settings that had nothing
 * to do with what was typed. Spaces and punctuation don't count, so "AI指令" finds "AI 指令".
 */
export function scoreSearchText(text: SearchText, query: string): number {
  const phrase = compact(query)
  if (phrase === "") return 0

  const title = compact(text.title)
  const places = text.places.map(compact)
  const description = compact(text.description ?? "")

  if (title === phrase) return 6
  if (title.startsWith(phrase)) return 5
  if (title.includes(phrase)) return 4
  if (places.some((place) => place.includes(phrase))) return 3
  if (description.includes(phrase)) return 2

  const all = [title, ...places, description].join(" ")
  const words = query.split(/\s+/).map(compact).filter(Boolean)
  return words.length > 1 && words.every((word) => all.includes(word)) ? 1 : 0
}

function compact(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/[\s\p{P}\p{S}]+/gu, "")
}
