import { CONTENT_WRAPPER_CLASS, TRANSLATION_ONLY_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { collectPageTextSample, detectPageLanguageLightweight } from "@/utils/content/page-language"
import { isShown } from "../manga/page-geometry"

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu
const HAN = /\p{Script=Han}/gu
const HANGUL = /\p{Script=Hangul}/gu
const LETTER = /\p{L}/gu

/** Of the kana and kanji in Japanese, more than this is kana: Chinese pages have some too. */
const JAPANESE_KANA_SHARE = 0.15

const count = (text: string, characters: RegExp) => text.match(characters)?.length ?? 0

/** A closed menu may list every language there is, and a translation in the page is ours. */
const isOfPage = (element: Element) =>
  !element.closest(`.${CONTENT_WRAPPER_CLASS},[${TRANSLATION_ONLY_ATTRIBUTE}]`) && isShown(element)

/**
 * The base language (`zh`) of the page as it is now; null where it can't be told. It is a guess:
 * in doubt the buttons come out, so a page taken for a foreign one is fine, and the reverse isn't.
 */
export async function findPageLanguage(): Promise<string | null> {
  const text = collectPageTextSample(document.body, isOfPage)
  // The detection goes by the script most letters are in, and an English word has more of them
  // than a Chinese one. Foreign posts under a Chinese interface mostly stay below a third.
  const third = count(text, LETTER) / 3
  const kana = count(text, KANA)
  const kanaAndHan = kana + count(text, HAN)
  if (kanaAndHan > third) return kana > kanaAndHan * JAPANESE_KANA_SHARE ? "ja" : "zh"
  if (count(text, HANGUL) > third) return "ko"

  const { detectedCodeOrUnd: code } = await detectPageLanguageLightweight(document, text)
  return code === "und" ? null : new Intl.Locale(code).language
}
