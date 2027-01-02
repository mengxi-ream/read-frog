import type { LanguageTag } from "@read-frog/definitions"
import { resolveLanguage } from "@read-frog/definitions"
import { francAll } from "franc"
import { data as francData } from "franc/data.js"
import { getMainEntry } from "./language-list"

/** How much a text looks like each language, the best first. Regional entries count as one. */
export type LanguageRanking = ReadonlyMap<LanguageTag, number>

/** The text a ranking was made for. Its weight is as in `TextPart`. */
export interface RankedText {
  text: string
  weight: number
}

/** franc reads no more characters of a text than this. */
const FRANC_READS = 2048

/** The length, in letters, that distances are measured at. */
const REFERENCE_LENGTH = 200

/** Up to this distance a language is as good an answer as the best one. */
const CLOSE_DISTANCE = 0.05

/** Beyond this distance the text is clearly not in the language. */
const FAR_DISTANCE = 0.1

let francCodes: Map<LanguageTag, string[]> | undefined

/** franc's codes of each language it can compare a text with. */
function getFrancCodes(): Map<LanguageTag, string[]> {
  if (francCodes) return francCodes
  francCodes = new Map()
  for (const languages of Object.values(francData)) {
    for (const code of Object.keys(languages)) {
      const tag = resolveLanguage(code)
      if (tag) francCodes.set(tag, [...(francCodes.get(tag) ?? []), code])
    }
  }
  return francCodes
}

/** False for a listed language that franc has no data for: it can't speak for it or against it. */
export function isKnownToFranc(tag: LanguageTag): boolean {
  return getFrancCodes().has(tag)
}

/**
 * Puts a text in one writing system to franc. With `among`, franc compares it with these languages
 * only, which costs a fraction of comparing it with all of them.
 */
export function rankLanguages(text: string, among?: Iterable<LanguageTag>): LanguageRanking {
  const only = among && [...among].flatMap((tag) => getFrancCodes().get(tag) ?? [])
  const ranking = new Map<LanguageTag, number>()
  if (only?.length === 0) return ranking
  for (const [code, score] of francAll(text, { minLength: 1, only })) {
    const tag = resolveLanguage(code)
    if (!tag) continue
    const entry = getMainEntry(tag)
    if (!ranking.has(entry)) ranking.set(entry, score)
  }
  return ranking
}

export function getBestLanguage(ranking: LanguageRanking): LanguageTag | null {
  return ranking.keys().next().value ?? null
}

/**
 * How far behind the best language of its ranking a language is; 0 for the best one.
 *
 * franc's scores move together as a text gets longer: in 200 letters of English, Spanish has 0.77
 * of the best score; in 2,000 letters, 0.97. Scaled back, a distance means the same at any length.
 */
function getDistance(ranking: LanguageRanking, tag: LanguageTag, { text, weight }: RankedText) {
  const best = getBestLanguage(ranking)
  if (best === null) return 1
  const lettersRead = weight * Math.min(1, FRANC_READS / text.length)
  const behind = 1 - (ranking.get(tag) ?? 0) / (ranking.get(best) ?? 1)
  return behind * Math.max(1, lettersRead / REFERENCE_LENGTH)
}

/** The shorter a text, the more its scores are left to chance: what counts as far is further then. */
function getCertainty({ weight }: RankedText): number {
  return Math.sqrt(Math.min(1, weight / REFERENCE_LENGTH))
}

/** Whether a text may as well be in this language: it is franc's answer or close to it. */
export function isClose(ranking: LanguageRanking, tag: LanguageTag, text: RankedText): boolean {
  return getDistance(ranking, tag, text) <= CLOSE_DISTANCE
}

/** Whether a text is clearly in another language. Between close and far, nothing is said. */
export function isFar(ranking: LanguageRanking, tag: LanguageTag, text: RankedText): boolean {
  return getDistance(ranking, tag, text) * getCertainty(text) > FAR_DISTANCE
}

/**
 * One of a few languages for a text. `likeliest` has the likelier language first, and the text
 * goes to the first one that is close: a short text says too little to overrule what is known.
 */
export function pickLanguage(
  text: RankedText,
  likeliest: readonly LanguageTag[],
): LanguageTag | null {
  const ranking = rankLanguages(text.text, likeliest)
  return likeliest.find((tag) => isClose(ranking, tag, text)) ?? getBestLanguage(ranking)
}
