import type { LanguageTag } from "@read-frog/definitions"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { getUiLocale } from "@/utils/i18n"
import { langCodeOfLocale } from "@/utils/layout-host/labels"

// The feature previews show someone who reads the options page's language, so they follow the UI
// language, not the language settings. A UI in any language but English is taken to be learning
// English: what is read is English, and what explains or translates it is in the UI's language. An
// English UI is taken to be reading French. Most English-UI installs translate into Chinese, but
// the previews were to show them another language. After Chinese, French is what they translate
// pages from into English most, and among the languages they translate into it is second only to
// Vietnamese, which mostly Vietnamese speakers learning English pick (PostHog, December 2026).

/** The top of a page in the language being read, as the reading previews show it. */
export interface PreviewPassage {
  lang: LanguageTag
  title: string
  /**
   * The text as the page breaks it into lines. The first two are one sentence, and the second
   * holds `selection`. The third starts the next sentence with `word`.
   */
  lines: readonly [string, string, string, string]
  /** What the selection toolbar preview selects. */
  selection: string
  /**
   * What the context menu preview selects: a word worth looking up. It is short, since the menus
   * open from its end and have to stay on the stage.
   */
  word: string
  /**
   * What the difficult words preview highlights besides `word`, the one under the pointer: words a
   * reader of the page might not know. Each is in the text once, so it is marked where it stands.
   */
  difficultWords: readonly string[]
}

export interface PreviewReading {
  passage: PreviewPassage
  /** The passage's first sentence in the reader's language. */
  translation: { lang: LanguageTag; text: string }
}

const ENGLISH_PASSAGE: PreviewPassage = {
  lang: "en",
  title: "The quiet craft of Mr. Kamiya",
  lines: [
    "Mr. Kamiya is not fighting against the world, but",
    "against things that could make the world take notice.",
    "Meticulous to a fault, he notes every small failure",
    "and rereads the list before the shop opens.",
  ],
  selection: "take notice",
  word: "Meticulous",
  difficultWords: ["notice", "fault"],
}

const FRENCH_PASSAGE: PreviewPassage = {
  lang: "fr",
  title: "Le savoir-faire discret de M. Kamiya",
  lines: [
    "M. Kamiya ne se bat pas contre le monde, mais",
    "contre ce qui pourrait attirer l’attention du monde.",
    "Méticuleux à l’extrême, il note chaque petit échec",
    "et relit la liste avant l’ouverture de la boutique.",
  ],
  selection: "attirer l’attention",
  word: "Méticuleux",
  difficultWords: ["bat", "attirer", "échec"],
}

export function passageSentence(passage: PreviewPassage): string {
  return `${passage.lines[0]} ${passage.lines[1]}`
}

const ENGLISH_SENTENCE_TRANSLATIONS: Record<Exclude<SupportedUiLocale, "en">, string> = {
  "zh-CN": "神谷先生不是在对抗世界，而是在对抗可能让世界为之侧目的事物。",
  "zh-TW": "神谷先生不是在對抗世界，而是在對抗可能讓世界為之側目的事物。",
  ja: "神谷さんが戦っているのは世界ではなく、世界の目を引きかねないものだ。",
  ko: "카미야 씨가 맞서는 것은 세상이 아니라, 세상의 이목을 끌 수 있는 것들이다.",
  ru: "Господин Камия борется не с миром, а с тем, что может привлечь внимание мира.",
  tr: "Bay Kamiya dünyaya karşı değil, dünyanın dikkatini çekebilecek şeylere karşı savaşıyor.",
  vi: "Ông Kamiya không chống lại thế giới, mà chống lại những điều có thể khiến thế giới chú ý.",
  es: "El señor Kamiya no lucha contra el mundo, sino contra lo que podría llamar la atención del mundo.",
  az: "Kamiya bəy dünyaya qarşı deyil, dünyanın diqqətini çəkə biləcək şeylərə qarşı mübarizə aparır.",
}

/** What the reading previews show a reader of `locale`. */
export function getPreviewReading(locale: SupportedUiLocale = getUiLocale()): PreviewReading {
  if (locale === "en") {
    return {
      passage: FRENCH_PASSAGE,
      translation: { lang: "en", text: passageSentence(ENGLISH_PASSAGE) },
    }
  }
  return {
    passage: ENGLISH_PASSAGE,
    translation: { lang: langCodeOfLocale(locale), text: ENGLISH_SENTENCE_TRANSLATIONS[locale] },
  }
}
