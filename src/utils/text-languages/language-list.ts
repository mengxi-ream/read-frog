import type { LanguageTag } from "@read-frog/definitions"
import { LANGUAGE_TAGS, resolveLanguage } from "@read-frog/definitions"

/**
 * A writing system, by its Unicode name. Chinese characters and kana are one here, "CJK": a
 * Japanese sentence mixes them.
 */
export type WritingSystem = string

const SYSTEM_BY_CLDR_SCRIPT: Record<string, WritingSystem> = {
  Hans: "CJK",
  Hant: "CJK",
  Jpan: "CJK",
  Kore: "Hang",
}

// Languages the web also writes in a second script. CLDR names one script per language.
const SECOND_SYSTEMS: Partial<Record<LanguageTag, WritingSystem[]>> = {
  az: ["Cyrl"],
  bs: ["Cyrl"],
  hif: ["Latn"],
  hnj: ["Latn"],
  kk: ["Latn"],
  ms: ["Arab"],
  pa: ["Arab"],
  sd: ["Deva"],
  sr: ["Latn"],
  tg: ["Latn"],
  tk: ["Cyrl"],
  ug: ["Latn", "Cyrl"],
  uz: ["Cyrl"],
  yi: ["Latn"],
}

interface LanguageList {
  bySystem: Map<WritingSystem, LanguageTag[]>
  entriesByLanguage: Map<string, LanguageTag[]>
}

let languageList: LanguageList | undefined

// Built on first use: `Intl.Locale` for the whole list is work no page should pay for an import.
function getLanguageList(): LanguageList {
  if (languageList) return languageList
  const bySystem = new Map<WritingSystem, LanguageTag[]>()
  const entriesByLanguage = new Map<string, LanguageTag[]>()
  for (const tag of LANGUAGE_TAGS) {
    const { language, script = "" } = new Intl.Locale(tag).maximize()
    const system = SYSTEM_BY_CLDR_SCRIPT[script] ?? script
    bySystem.set(system, [...(bySystem.get(system) ?? []), tag])
    // Not Chinese: its characters tell Simplified from Traditional.
    if (language !== "zh") {
      entriesByLanguage.set(language, [...(entriesByLanguage.get(language) ?? []), tag])
    }
  }
  languageList = { bySystem, entriesByLanguage }
  return languageList
}

export function getWritingSystems(): WritingSystem[] {
  return [...getLanguageList().bySystem.keys()]
}

/** The listed languages whose usual writing system this is. */
export function getLanguagesWrittenIn(system: WritingSystem): readonly LanguageTag[] {
  return getLanguageList().bySystem.get(system) ?? []
}

export function canBeWrittenIn(tag: LanguageTag, system: WritingSystem): boolean {
  return (
    getLanguagesWrittenIn(system).includes(tag) || (SECOND_SYSTEMS[tag]?.includes(system) ?? false)
  )
}

/**
 * The entries of the list that are one language written alike: Brazilian and European Portuguese,
 * Persian and Dari. No text tells them apart; only a label does.
 */
export function getRegionalEntries(tag: LanguageTag): readonly LanguageTag[] {
  return getLanguageList().entriesByLanguage.get(new Intl.Locale(tag).language) ?? [tag]
}

/** The entry that stands for a language with several regional ones while nothing says which. */
export function getMainEntry(tag: LanguageTag): LanguageTag {
  return getRegionalEntries(tag)[0] ?? tag
}

/**
 * Every entry a text in this language can be read as: the one its label names, or else all of them.
 */
export function getReadableEntries(
  tag: LanguageTag,
  namedEntry: LanguageTag | null,
): readonly LanguageTag[] {
  const entries = getRegionalEntries(tag)
  return namedEntry && entries.includes(namedEntry) ? [namedEntry] : entries
}

/** The listed language a label names, the first one when it lists several (`en-US, fr`). */
export function resolveLanguageCodeFromLocale(
  label: string | null | undefined,
): LanguageTag | null {
  for (const token of label?.split(/[,;]/) ?? []) {
    const tag = resolveLanguage(token)
    if (tag) return tag
  }
  return null
}

/** What a page or a caption track says about its own language. */
export interface DeclaredLanguage {
  /** The main entry, when the language has several regional ones. */
  language: LanguageTag
  /** The regional entry the label names ("pt-PT", "prs"); null for a bare "pt". */
  regionalEntry: LanguageTag | null
}

export function readDeclaredLanguage(label: string | null | undefined): DeclaredLanguage | null {
  const tag = resolveLanguageCodeFromLocale(label)
  if (!label || !tag) return null
  const language = getMainEntry(tag)
  if (getRegionalEntries(tag).length === 1) return { language, regionalEntry: null }
  // "pt-AO" lands on the Brazilian entry, and names neither.
  const { region } = new Intl.Locale(tag).maximize()
  const isNamed = tag !== language || new RegExp(`[-_]${region}\\b`, "i").test(label)
  return { language, regionalEntry: isNamed ? tag : null }
}
