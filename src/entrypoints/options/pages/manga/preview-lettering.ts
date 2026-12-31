import type { LanguageTag } from "@read-frog/definitions"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { getUiLocale } from "@/utils/i18n"

/** Text in a speech bubble, broken into lines, or into columns where its language has them. */
export interface Lettering {
  text: string
  /** The font size, in the drawing's own pixels. */
  size: number
}

/** What is in the page's two bubbles in one language. */
export interface PageLettering {
  lang: LanguageTag
  /** Whether it is set in columns: Japanese manga is, and so is what the extension puts there in Chinese. */
  columns?: boolean
  bubbles: readonly [Lettering, Lettering]
}

const JAPANESE: PageLettering = {
  lang: "ja",
  columns: true,
  bubbles: [
    { text: "終電…\n行っちゃ\nった", size: 44 },
    { text: "待って\nよぉ", size: 38 },
  ],
}

const ENGLISH: PageLettering = {
  lang: "en",
  bubbles: [
    { text: "The last\ntrain…\nit's gone.", size: 38 },
    { text: "Wait\nup!", size: 38 },
  ],
}

/** The manga is Japanese, or English for a Japanese UI; the translation is in the UI's language. */
const TRANSLATIONS: Record<SupportedUiLocale, PageLettering> = {
  en: ENGLISH,
  ja: {
    lang: "ja",
    bubbles: [
      { text: "終電…\n行っちゃった", size: 35 },
      { text: "待って\nよぉ", size: 34 },
    ],
  },
  "zh-CN": {
    lang: "zh-Hans",
    columns: true,
    bubbles: [
      { text: "末班车\n已经\n开走了", size: 44 },
      { text: "等等\n我啊", size: 38 },
    ],
  },
  "zh-TW": {
    lang: "zh-Hant",
    columns: true,
    bubbles: [
      { text: "末班車\n已經\n開走了", size: 44 },
      { text: "等等\n我啊", size: 38 },
    ],
  },
  ko: {
    lang: "ko",
    bubbles: [
      { text: "막차가…\n떠나 버렸어", size: 40 },
      { text: "같이\n가!", size: 38 },
    ],
  },
  ru: {
    lang: "ru",
    bubbles: [
      { text: "Последний\nпоезд…\nушёл", size: 35 },
      { text: "Эй,\nстой!", size: 32 },
    ],
  },
  tr: {
    lang: "tr",
    bubbles: [
      { text: "Son tren…\ngitti bile", size: 40 },
      { text: "Bekle\nbeni!", size: 32 },
    ],
  },
  vi: {
    lang: "vi",
    bubbles: [
      { text: "Chuyến tàu\ncuối… đi\nmất rồi", size: 36 },
      { text: "Đợi\nvới!", size: 38 },
    ],
  },
  es: {
    lang: "es",
    bubbles: [
      { text: "El último\ntren… ya\nse ha ido", size: 38 },
      { text: "¡Eh,\nespera!", size: 26 },
    ],
  },
  az: {
    lang: "az",
    bubbles: [
      { text: "Son qatar…\nçıxıb gedib", size: 36 },
      { text: "Məni\ngözlə!", size: 30 },
    ],
  },
}

export interface PreviewLettering {
  original: PageLettering
  translation: PageLettering
}

export function getPreviewLettering(): PreviewLettering {
  const locale = getUiLocale()
  return {
    original: locale === "ja" ? ENGLISH : JAPANESE,
    translation: TRANSLATIONS[locale],
  }
}
