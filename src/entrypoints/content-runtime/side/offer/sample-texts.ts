import type { LanguageTag } from "@read-frog/definitions"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { langCodeOfLocale } from "@/utils/layout-host/labels"

// The samples speak the interface's language: what is translated is in another one, and the
// translation in the reader's. They are pictures, so their words are here and not in the locales.

/** One language's side of a sample. */
export interface SampleSide<Text> {
  lang: LanguageTag
  text: Text
}

/** The title and the subtitle fit in the left half: the divider rests in the middle. */
export interface ChartText {
  title: string
  subtitle: string
  /** Under the bars: 4, 8, 12 and 16 hours of light. */
  hours: readonly [string, string, string, string]
  /** Over the last bar, twice as tall as the first. */
  note: string
}

const everyHours = (write: (hours: number) => string): ChartText["hours"] => [
  write(4),
  write(8),
  write(12),
  write(16),
]

const CHART_TEXTS: Record<SupportedUiLocale | "fr", ChartText> = {
  en: {
    title: "Light and growth",
    subtitle: "Seedling height, day 30 (cm)",
    hours: everyHours((hours) => `${hours} hours`),
    note: "Twice as tall",
  },
  fr: {
    title: "Lumière et pousse",
    subtitle: "Taille à 30 jours (cm)",
    hours: everyHours((hours) => `${hours} heures`),
    note: "Deux fois plus haut",
  },
  "zh-CN": {
    title: "光照与生长",
    subtitle: "第 30 天的苗高（厘米）",
    hours: everyHours((hours) => `${hours} 小时`),
    note: "高了一倍",
  },
  "zh-TW": {
    title: "光照與生長",
    subtitle: "第 30 天的苗高（公分）",
    hours: everyHours((hours) => `${hours} 小時`),
    note: "高了一倍",
  },
  ja: {
    title: "光と成長",
    subtitle: "30日目の苗の高さ（cm）",
    hours: everyHours((hours) => `${hours}時間`),
    note: "高さは2倍",
  },
  ko: {
    title: "빛과 성장",
    subtitle: "30일째 모종 높이(cm)",
    hours: everyHours((hours) => `${hours}시간`),
    note: "키가 2배",
  },
  ru: {
    title: "Свет и рост",
    subtitle: "Высота на 30-й день (см)",
    hours: ["4 часа", "8 часов", "12 часов", "16 часов"],
    note: "Вдвое выше",
  },
  tr: {
    title: "Işık ve büyüme",
    subtitle: "30. günde fide boyu (cm)",
    hours: everyHours((hours) => `${hours} saat`),
    note: "İki kat uzun",
  },
  vi: {
    title: "Ánh sáng và cây",
    subtitle: "Cao sau 30 ngày (cm)",
    hours: everyHours((hours) => `${hours} giờ`),
    note: "Cao gấp đôi",
  },
  es: {
    title: "Luz y crecimiento",
    subtitle: "Altura a los 30 días (cm)",
    hours: everyHours((hours) => `${hours} horas`),
    note: "El doble de alto",
  },
  az: {
    title: "İşıq və böyümə",
    subtitle: "30-cu gündə boy (sm)",
    hours: everyHours((hours) => `${hours} saat`),
    note: "İki dəfə hündür",
  },
}

export interface BubbleText {
  /** A line, or in Chinese and Japanese a column, on each. */
  lines: string
  /** In hundredths of the picture's width. */
  size: number
}

/** The right panel's bubble, then the left one's. */
export type MangaText = readonly [BubbleText, BubbleText]

const MANGA_TEXTS: Record<SupportedUiLocale, MangaText> = {
  ja: [
    { lines: "もう\n帰ら\nなきゃ", size: 4.3 },
    { lines: "まだ\n帰したく\nない", size: 4.3 },
  ],
  "zh-CN": [
    { lines: "我该\n回去了", size: 5.2 },
    { lines: "我还不想\n让你走", size: 5.2 },
  ],
  "zh-TW": [
    { lines: "我該\n回去了", size: 5.2 },
    { lines: "我還不想\n讓你走", size: 5.2 },
  ],
  en: [
    { lines: "I should\nget going.", size: 4.2 },
    { lines: "I'm not\nready to\nlet you go.", size: 4.2 },
  ],
  ko: [
    { lines: "이제\n가야 해요", size: 4.8 },
    { lines: "아직\n보내기\n싫어", size: 5 },
  ],
  ru: [
    { lines: "Мне\nпора.", size: 5 },
    { lines: "Я ещё\nне хочу тебя\nотпускать.", size: 3.6 },
  ],
  tr: [
    { lines: "Artık\ngitmeliyim.", size: 4 },
    { lines: "Gitmeni\nistemiyorum.", size: 3.8 },
  ],
  vi: [
    { lines: "Em phải\nvề rồi.", size: 4.6 },
    { lines: "Anh chưa\nmuốn để\nem đi.", size: 4.4 },
  ],
  es: [
    { lines: "Debería\nirme ya.", size: 4.4 },
    { lines: "Aún no\nquiero que\nte vayas.", size: 4.2 },
  ],
  az: [
    { lines: "Artıq\ngetməliyəm.", size: 3.8 },
    { lines: "Hələ\ngetməyini\nistəmirəm.", size: 3.8 },
  ],
}

export interface SampleSides<Text> {
  from: SampleSide<Text>
  to: SampleSide<Text>
}

export function getChartSides(locale: SupportedUiLocale): SampleSides<ChartText> {
  const from = locale === "en" ? "fr" : "en"
  return {
    from: { lang: from, text: CHART_TEXTS[from] },
    to: { lang: langCodeOfLocale(locale), text: CHART_TEXTS[locale] },
  }
}

/** What the manga and the street are translated from: Japanese, and for its readers English. */
export function sourceLocaleOf(locale: SupportedUiLocale): "ja" | "en" {
  return locale === "ja" ? "en" : "ja"
}

export function getMangaSides(locale: SupportedUiLocale): SampleSides<MangaText> {
  const from = sourceLocaleOf(locale)
  return {
    from: { lang: from, text: MANGA_TEXTS[from] },
    to: { lang: langCodeOfLocale(locale), text: MANGA_TEXTS[locale] },
  }
}
