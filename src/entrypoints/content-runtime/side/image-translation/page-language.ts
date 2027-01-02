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
 * The base language (`zh`) of the page as it is now; null where it can't be told, and the buttons
 * come out. It is a guess: where it is wrong, the right-click menu and the Toolkit are there.
 */
export async function findPageLanguage(): Promise<string | null> {
  const text = collectPageTextSample(document.body, isOfPage)
  const letters = count(text, LETTER)
  // A third is a lot, as an English word has more letters than a Chinese one. Few characters may
  // be no more than the site's own menus around foreign posts: those take half.
  const isWrittenIn = (characters: number) => characters > letters / (characters < 200 ? 2 : 3)
  const kana = count(text, KANA)
  const kanaAndHan = kana + count(text, HAN)
  if (isWrittenIn(kanaAndHan)) return kana > kanaAndHan * JAPANESE_KANA_SHARE ? "ja" : "zh"
  if (isWrittenIn(count(text, HANGUL))) return "ko"

  const { detectedCodeOrUnd } = await detectPageLanguageLightweight(document, text)
  const { language } = new Intl.Locale(detectedCodeOrUnd)
  // By the count it is in none of the three: the detection has them from what the site declares.
  return ["und", "zh", "ja", "ko"].includes(language) ? null : language
}
