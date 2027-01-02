import type { LanguageTag } from "@read-frog/definitions"
import { CONTENT_WRAPPER_CLASS, TRANSLATION_ONLY_ATTRIBUTE } from "@/utils/constants/dom-labels"
import {
  collectPageTextSample,
  detectPageLanguageLightweight,
  getDeclaredPageLanguage,
  MIN_TEXT_LENGTH_FOR_METADATA_VERIFICATION,
} from "@/utils/content/page-language"
import { isShown } from "../manga/page-geometry"

/** Franc takes these for each other, whatever the length: the page's own word decides. */
const CLOSE_LANGUAGES: readonly LanguageTag[][] = [
  ["hr", "bs", "sr"],
  ["id", "ms"],
]

/**
 * How much of the kana and kanji on a page is kana: at least 17% on the Japanese pages looked at,
 * at most 11% on Chinese ones, also where the site around them is Japanese.
 */
const JAPANESE_KANA_SHARE = 0.15
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu
const HAN = /\p{Script=Han}/gu

/** Common characters that only one of the two ways of writing Chinese has. */
const SIMPLIFIED =
  /[这个们来说时会国为对学过发经还现开关问间长见两样头没让将给从进动车门书电实应网图无业东点线报员机产]/g
const TRADITIONAL =
  /[這個們來說時會國為對學過發經還現開關問間長見兩樣頭沒讓將給從進動車門書電實應網圖無業東點線報員機產]/g

const count = (text: string, characters: RegExp) => text.match(characters)?.length ?? 0

/** A closed menu may list every language there is, and a translation in the page is ours. */
const isOfPage = (element: Element) =>
  !element.closest(`.${CONTENT_WRAPPER_CLASS},[${TRANSLATION_ONLY_ATTRIBUTE}]`) && isShown(element)

/** The language of the page as it is now; null where it can't be told. */
export async function findPageLanguage(): Promise<LanguageTag | null> {
  const bodyText = collectPageTextSample(document.body, isOfPage)
  const found = await detectPageLanguageLightweight(document, bodyText)
  const code = found.detectedCodeOrUnd
  if (code === "und") return null

  const declared = getDeclaredPageLanguage(document)
  if (
    declared &&
    CLOSE_LANGUAGES.some((group) => group.includes(declared) && group.includes(code))
  ) {
    return declared
  }

  // To franc, Chinese with a single kana in it is Japanese, and there is one kind of Chinese.
  const text = `${document.title} ${bodyText}`
  const kana = count(text, KANA)
  const kanaAndHan = kana + count(text, HAN)
  const isDeclared = declared === "ja" && kanaAndHan < MIN_TEXT_LENGTH_FOR_METADATA_VERIFICATION
  const isJapanese = code === "ja" && (isDeclared || kana > kanaAndHan * JAPANESE_KANA_SHARE)
  if (isJapanese || !["ja", "zh-Hans", "zh-Hant"].includes(code)) return code
  const more = count(text, TRADITIONAL) - count(text, SIMPLIFIED)
  if (more === 0) return code === "ja" ? "zh-Hans" : code
  return more > 0 ? "zh-Hant" : "zh-Hans"
}
