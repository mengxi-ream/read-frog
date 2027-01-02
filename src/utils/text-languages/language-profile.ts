import type { LanguageTag } from "@read-frog/definitions"
import type { CjkReading } from "./chinese"
import type { DeclaredLanguage, WritingSystem } from "./language-list"
import type { LanguageRanking, RankedText } from "./language-ranking"
import type { TextPart } from "./text-parts"
import { readCjk } from "./chinese"
import { canBeWrittenIn, getLanguagesWrittenIn, getReadableEntries } from "./language-list"
import {
  getBestLanguage,
  isClose,
  isFar,
  isKnownToFranc,
  pickLanguage,
  rankLanguages,
} from "./language-ranking"
import { MIN_WORDS_OF_A_LANGUAGE } from "./text-parts"

/** Which languages a whole text holds (a page, a caption track), and how much of each. */
export interface LanguageProfile {
  /**
   * Each language's share of the text, the largest first. One below `MIN_SHARE` is left out: it is
   * a stray line or a wrong guess.
   */
  shares: ReadonlyMap<LanguageTag, number>
  /** The regional entry the page or track itself names; see `DeclaredLanguage`. */
  regionalEntry: LanguageTag | null
  /** False when a second language could hold `MIN_SHARE` of the text and still go unnoticed. */
  hasEnoughText: boolean
}

/** From this share of a text on, a language is really there. */
export const MIN_SHARE = 0.1

/** A language with at least this much text beside the largest one is a full version of the text. */
export const FULL_VERSION_RATIO = 0.6

/** franc names a text reliably from about this many letters on. */
export const MIN_LETTERS_TO_NAME = 100

/** Text in letters that several languages share is joined into stretches this long to be named. */
const STRETCH_LETTERS = 200

/** How many characters of a page or a caption track are read: enough to name it, at a fixed cost. */
export const MAX_CHARACTERS_READ = 20_000

/** Lets the browser take its turn when this slice of the work has taken long enough. */
export type Pause = () => Promise<void>

type Weights = Map<LanguageTag, number>

function addWeight(weights: Weights, tag: LanguageTag, weight: number) {
  weights.set(tag, (weights.get(tag) ?? 0) + weight)
}

function byWeight(weights: Weights): LanguageTag[] {
  return [...weights].sort((a, b) => b[1] - a[1]).map(([tag]) => tag)
}

function getTotalWeight(parts: readonly RankedText[]): number {
  return parts.reduce((total, part) => total + part.weight, 0)
}

function joinTexts(parts: readonly RankedText[]): RankedText {
  return { text: parts.map((part) => part.text).join(" "), weight: getTotalWeight(parts) }
}

function joinIntoStretches(parts: readonly RankedText[]): RankedText[] {
  const stretches: RankedText[][] = []
  let weight = STRETCH_LETTERS
  for (const part of parts) {
    if (weight >= STRETCH_LETTERS) {
      stretches.push([])
      weight = 0
    }
    stretches.at(-1)!.push(part)
    weight += part.weight
  }
  // A tail too short to be named joins the stretch before it.
  if (stretches.length > 1 && weight < MIN_LETTERS_TO_NAME) {
    const tail = stretches.pop()!
    stretches.at(-1)!.push(...tail)
  }
  return stretches.map(joinTexts)
}

/**
 * The languages single pieces of this text look like, from a sample of them. Comparing the rest
 * with these only gives the same answers for a fraction of the work.
 */
async function sampleLanguages(parts: readonly TextPart[], pause: Pause) {
  const step = Math.max(1, Math.ceil(getTotalWeight(parts) / (MAX_CHARACTERS_READ * MIN_SHARE)))
  const languages = new Set<LanguageTag>()
  for (let index = 0; index < parts.length; index += step) {
    const language = getBestLanguage(rankLanguages(parts[index]!.text))
    if (language) languages.add(language)
    await pause()
  }
  return languages
}

/**
 * Names text stretch by stretch. A stretch goes to the language the page declares, or else to the
 * most common one, unless the text speaks against it.
 */
async function nameStretches(
  parts: readonly TextPart[],
  declared: LanguageTag | null,
  candidates: ReadonlySet<LanguageTag>,
  pause: Pause,
): Promise<Weights> {
  const among = declared ? [declared, ...candidates] : candidates
  const named: { stretch: RankedText; ranking: LanguageRanking }[] = []
  const answers: Weights = new Map()
  for (const stretch of joinIntoStretches(parts)) {
    let ranking = rankLanguages(stretch.text, among)
    if (ranking.size === 0) ranking = rankLanguages(stretch.text)
    named.push({ stretch, ranking })
    const best = getBestLanguage(ranking)
    if (best) addWeight(answers, best, stretch.weight)
    await pause()
  }

  const weights: Weights = new Map()
  const likeliest = [...(declared ? [declared] : []), ...byWeight(answers)]
  for (const { stretch, ranking } of named) {
    const language = likeliest.find(
      (tag) => isClose(ranking, tag, stretch) || (tag === declared && !isKnownToFranc(tag)),
    )
    if (language) addWeight(weights, language, stretch.weight)
  }
  return weights
}

/**
 * Looks for a second language in the same letters that is mixed in piece by piece ("Me encanta." /
 * "I love it."). Joined text hides it, and one piece alone is too short to name. But its pieces fit
 * the first language worse than the rest do: the tenth of the text that fits it least, read as one
 * text, is then clearly another language.
 */
async function findSecondLanguage(
  parts: readonly TextPart[],
  first: LanguageTag,
  candidates: ReadonlySet<LanguageTag>,
  pause: Pause,
): Promise<LanguageTag | null> {
  const total = getTotalWeight(parts)
  const sampleWeight = Math.max(total * MIN_SHARE, STRETCH_LETTERS)
  if (total < sampleWeight + MIN_LETTERS_TO_NAME || !isKnownToFranc(first)) return null

  const among = new Set([first, ...candidates])
  const fits: { part: TextPart; ranking: LanguageRanking; fit: number }[] = []
  for (const part of parts) {
    const ranking = rankLanguages(part.text, among)
    const best = getBestLanguage(ranking)
    const fit = best ? (ranking.get(first) ?? 0) / ranking.get(best)! : 1
    fits.push({ part, ranking, fit })
    await pause()
  }

  const leastFitting: TextPart[] = []
  let weight = 0
  for (const { part } of [...fits].sort((a, b) => a.fit - b.fit)) {
    if (weight >= sampleWeight) break
    leastFitting.push(part)
    weight += part.weight
  }
  const isClearlyAnother = (text: RankedText, tag: LanguageTag | null) => {
    const ranking = rankLanguages(text.text)
    const best = getBestLanguage(ranking)
    return best !== null && (tag ?? best) === best && best !== first && isFar(ranking, first, text)
      ? best
      : null
  }
  const second = isClearlyAnother(joinTexts(leastFitting), null)
  if (!second) return null
  await pause()

  // It is believed only when all the pieces that fit it better, read as one text, are clearly in it
  // too, and the rest is still a full version of the text: the first language was read from longer
  // stretches.
  const pieces = fits.filter(({ part, ranking }) => {
    const both = among.has(second) ? ranking : rankLanguages(part.text, [first, second])
    return (both.get(second) ?? 0) > (both.get(first) ?? 0)
  })
  const text = joinTexts(pieces.map(({ part }) => part))
  const isBelieved =
    isClearlyAnother(text, second) !== null &&
    total - text.weight >= text.weight * FULL_VERSION_RATIO
  return isBelieved ? second : null
}

/**
 * Much of this text can be in more than one language, and goes with the rest: text without kana
 * whose characters Japanese uses too (会社概要) to Japanese or Chinese, whichever has more text that
 * can be nothing else, and 其他 to the kind of Chinese there is most of.
 */
function nameCjk(
  readings: readonly (CjkReading & { weight: number })[],
  declared: LanguageTag | null,
): Weights {
  const weights: Weights = new Map()
  let clearlyJapanese = 0
  let clearlyChinese = 0
  for (const { isJapanese, mayBeJapanese, weight } of readings) {
    if (isJapanese) clearlyJapanese += weight
    else if (!mayBeJapanese) clearlyChinese += weight
  }
  const isMostlyJapanese =
    clearlyJapanese === clearlyChinese ? declared === "ja" : clearlyJapanese > clearlyChinese

  let anyChinese = 0
  for (const { isJapanese, mayBeJapanese, chinese, weight } of readings) {
    if (isJapanese || (mayBeJapanese && isMostlyJapanese)) addWeight(weights, "ja", weight)
    else if (chinese.includes("zh-Hans") && chinese.includes("zh-Hant")) anyChinese += weight
    else addWeight(weights, chinese[0]!, weight)
  }
  if (anyChinese > 0) {
    const kinds: LanguageTag[] = ["zh-Hans", "zh-Hant", "yue"]
    const found = byWeight(weights).find((tag) => kinds.includes(tag))
    const declaredKind = kinds.find((tag) => tag === declared)
    addWeight(weights, found ?? declaredKind ?? "zh-Hans", anyChinese)
  }
  return weights
}

async function nameSharedLetters(
  system: WritingSystem,
  parts: readonly TextPart[],
  declared: DeclaredLanguage | null,
  pause: Pause,
): Promise<Weights> {
  const declaredHere =
    declared && canBeWrittenIn(declared.language, system) ? declared.language : null
  const total = getTotalWeight(parts)
  // Too little text to speak against the label, or to be named without one.
  if (total < MIN_LETTERS_TO_NAME) return new Map(declaredHere ? [[declaredHere, total]] : [])

  const candidates = await sampleLanguages(parts, pause)
  const weights = await nameStretches(parts, declaredHere, candidates, pause)
  const [first] = byWeight(weights)
  if (!first) return weights

  const second = await findSecondLanguage(parts, first, candidates, pause)
  if (!second) return weights
  const shared: Weights = new Map()
  for (const part of parts)
    addWeight(shared, pickLanguage(part, [first, second]) ?? first, part.weight)
  return shared
}

/**
 * Tells which languages a text holds, and how much of each.
 *
 * The characters decide wherever they can: a script that one listed language is written in, or the
 * characters that only Simplified or only Traditional Chinese has. Text in letters that several
 * languages share is put to franc, which is reliable on long text only, so its pieces are joined
 * first. What the page or the track declares about itself has the last word, where the text does
 * not speak against it.
 */
export async function profileLanguages(
  pieces: readonly (readonly TextPart[])[],
  declared: DeclaredLanguage | null,
  pause: Pause,
): Promise<LanguageProfile> {
  const allParts = pieces.flat()
  // Short pieces (names, buttons, dates) count only when there is nothing else.
  const phrases = allParts.filter((part) => part.words >= MIN_WORDS_OF_A_LANGUAGE)
  const cjk: (CjkReading & { weight: number })[] = []
  const weights: Weights = new Map()
  const sharedLetters = new Map<WritingSystem, TextPart[]>()

  for (const part of phrases.length > 0 ? phrases : allParts) {
    await pause()
    if (part.system === "CJK") {
      cjk.push({ ...readCjk(part.text, part.kana), weight: part.weight })
      continue
    }
    const [language, ...others] = getLanguagesWrittenIn(part.system)
    if (!language) continue
    if (others.length === 0) {
      addWeight(weights, language, part.weight)
      continue
    }
    const parts = sharedLetters.get(part.system)
    if (parts) parts.push(part)
    else sharedLetters.set(part.system, [part])
  }

  for (const [tag, weight] of nameCjk(cjk, declared?.language ?? null)) {
    addWeight(weights, tag, weight)
  }
  for (const [system, parts] of sharedLetters) {
    for (const [tag, weight] of await nameSharedLetters(system, parts, declared, pause)) {
      addWeight(weights, tag, weight)
    }
  }

  // There is no text to speak against the label, or too little to name.
  if (weights.size === 0 && declared) addWeight(weights, declared.language, 1)

  const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0)
  const shares = byWeight(weights)
    .map((tag): [LanguageTag, number] => [tag, weights.get(tag)! / total])
    .filter(([, share]) => share >= MIN_SHARE)
  return {
    shares: new Map(shares),
    regionalEntry: declared?.regionalEntry ?? null,
    hasEnoughText: total * MIN_SHARE >= STRETCH_LETTERS,
  }
}

/**
 * Every listed language the largest language of a text can be read as: both entries of Portuguese
 * when nothing says which. Empty when the text could not be named.
 */
export function getMainLanguages(profile: LanguageProfile): readonly LanguageTag[] {
  const main = profile.shares.keys().next().value
  return main ? getReadableEntries(main, profile.regionalEntry) : []
}
