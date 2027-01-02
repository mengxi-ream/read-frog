import type { LanguageTag } from "@read-frog/definitions"
import type { LanguageProfile } from "./language-profile"
import type { TextPart } from "./text-parts"
import { readCjk } from "./chinese"
import {
  canBeWrittenIn,
  getLanguagesWrittenIn,
  getMainEntry,
  getReadableEntries,
} from "./language-list"
import { FULL_VERSION_RATIO, MIN_LETTERS_TO_NAME, MIN_SHARE } from "./language-profile"
import { getBestLanguage, isClose, isFar, pickLanguage, rankLanguages } from "./language-ranking"

/** One part of a piece of text, with its language. */
export interface NamedPart {
  /** What it is counted under: its language, or its writing system when nothing tells. */
  name: string
  /**
   * Every listed language it can be read as, the likeliest first: 其他 is Simplified and
   * Traditional Chinese alike.
   */
  readableAs: readonly LanguageTag[]
  weight: number
}

interface NamingContext {
  /** The text around the piece. */
  profile: LanguageProfile
  /** The languages the person reads. */
  readers: readonly LanguageTag[]
  /**
   * What the languages around a piece count for, where it is in letters that several languages
   * share and too short to be named alone. They can `decide`, also where its words do not fit them,
   * or only `suggest`, unless its words speak against them, or be `ignored`. For Chinese
   * characters, regional entries (pt-PT) and longer pieces, the profile counts whatever this says.
   */
  surroundings: "decide" | "suggest" | "ignored"
}

function nameSharedLetters(
  part: TextPart,
  { profile, readers, surroundings }: NamingContext,
): LanguageTag | null {
  const around = [...profile.shares.keys()].filter((tag) => canBeWrittenIn(tag, part.system))
  const readersHere = readers.map(getMainEntry).filter((tag) => canBeWrittenIn(tag, part.system))

  if (part.weight < MIN_LETTERS_TO_NAME) {
    // Too short to be named alone: it is in one of the languages around it.
    if (around.length > 0 && surroundings !== "ignored") {
      const language = around.length === 1 ? around[0]! : (pickLanguage(part, around) ?? around[0]!)
      const isBelieved =
        surroundings === "decide" || !isFar(rankLanguages(part.text), language, part)
      return isBelieved ? language : null
    }
    // Or nothing around it counts, as for a lone English line on a Chinese page. A language the
    // person reads is believed when it fits; franc's own guess is not.
    const ranking = rankLanguages(part.text)
    return readersHere.find((tag) => isClose(ranking, tag, part)) ?? null
  }

  const ranking = rankLanguages(part.text)
  const best = getBestLanguage(ranking)
  if (best && around.includes(best)) return best
  const likely =
    around.length > 0
      ? around.find((tag) =>
          // franc has no data for the language around it: only a clear answer speaks against that.
          ranking.has(tag) ? isClose(ranking, tag, part) : !isFar(ranking, tag, part),
        )
      : readersHere.find((tag) => isClose(ranking, tag, part))
  return likely ?? best
}

function getReadableLanguages(part: TextPart, context: NamingContext): readonly LanguageTag[] {
  const { shares, regionalEntry } = context.profile
  if (part.system === "CJK") {
    const { isJapanese, chinese, mayBeJapanese, mayBeCantonese } = readCjk(part.text, part.kana)
    const isMandarinAround = shares.has("zh-Hans") || shares.has("zh-Hant")
    const isCantoneseAround = shares.has("yue")
    const isChineseAround = isMandarinAround || isCantoneseAround
    if (isJapanese || (mayBeJapanese && shares.has("ja") && !isChineseAround)) return ["ja"]
    return mayBeCantonese && (isCantoneseAround || !isMandarinAround)
      ? [...chinese, "yue"]
      : chinese
  }

  const choices = getLanguagesWrittenIn(part.system)
  const language = choices.length === 1 ? choices[0]! : nameSharedLetters(part, context)
  return language ? getReadableEntries(language, regionalEntry) : []
}

/** Names the parts of a short piece of text (a paragraph, a caption line) by the text around it. */
export function nameParts(parts: readonly TextPart[], context: NamingContext): NamedPart[] {
  const getShare = (tag: LanguageTag) => context.profile.shares.get(tag) ?? 0
  return parts.map((part) => {
    const readableAs = [...getReadableLanguages(part, context)].sort(
      (a, b) => getShare(b) - getShare(a),
    )
    return { name: readableAs[0] ?? part.system, readableAs, weight: part.weight }
  })
}

/**
 * Whether somebody who reads `readers` can read a text, given as its pieces: one for a paragraph,
 * one per caption for a caption track.
 *
 * Their languages must be a full version of it: at least 60% as much text as the largest other
 * language has. That leaves a bilingual paragraph alone, and not one with a short quotation in
 * their language. And next to no piece may be without them: a track that changes language halfway
 * has as much of theirs as of the other, and its second half is unreadable.
 */
export function canRead(
  pieces: readonly (readonly NamedPart[])[],
  readers: readonly LanguageTag[],
): boolean {
  let total = 0
  let readable = 0
  let inUnreadablePieces = 0
  const others = new Map<string, number>()
  for (const parts of pieces) {
    let weight = 0
    let readableHere = 0
    for (const part of parts) {
      weight += part.weight
      if (part.readableAs.some((tag) => readers.includes(tag))) readableHere += part.weight
      else others.set(part.name, (others.get(part.name) ?? 0) + part.weight)
    }
    total += weight
    readable += readableHere
    if (readableHere === 0) inUnreadablePieces += weight
  }
  const largestOther = Math.max(0, ...others.values())
  return (
    readable > 0 &&
    readable >= largestOther * FULL_VERSION_RATIO &&
    inUnreadablePieces <= total * MIN_SHARE
  )
}
