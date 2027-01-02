import type { ReactNode } from "react"
import type { ChartText, MangaText, SampleSide } from "./sample-texts"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { useMemo, useState } from "react"
import mangaPicture from "@/assets/translation-samples/manga.webp?url&no-inline"
import streetAz from "@/assets/translation-samples/street-az.webp?url&no-inline"
import streetEn from "@/assets/translation-samples/street-en.webp?url&no-inline"
import streetEs from "@/assets/translation-samples/street-es.webp?url&no-inline"
import streetJa from "@/assets/translation-samples/street-ja.webp?url&no-inline"
import streetKo from "@/assets/translation-samples/street-ko.webp?url&no-inline"
import streetRu from "@/assets/translation-samples/street-ru.webp?url&no-inline"
import streetTr from "@/assets/translation-samples/street-tr.webp?url&no-inline"
import streetVi from "@/assets/translation-samples/street-vi.webp?url&no-inline"
import streetZhCN from "@/assets/translation-samples/street-zh-CN.webp?url&no-inline"
import streetZhTW from "@/assets/translation-samples/street-zh-TW.webp?url&no-inline"
import streetPicture from "@/assets/translation-samples/street.webp?url&no-inline"
import { normalizeLogoUrl } from "@/components/provider-icon"
import { getUiLocale, i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { mangaFontFamily } from "../manga/render"
import { Compare } from "./compare"
import { getChartSides, getMangaSides, sourceLocaleOf } from "./sample-texts"

/** What a sample shows: manga, the standard translation of a picture, or the advanced one. */
export type SampleName = "manga" | "standard" | "advanced"

interface Layer {
  image?: string
  drawing?: ReactNode
}

/** The layers of a sample: what both sides have, and what each has alone. */
type Sample = Record<"back" | "from" | "to", Layer>

const CHART_VALUES = [14, 18, 23, 28] as const
const CHART_GRID = [0, 10, 20, 30] as const
const CHART_BASE = 64
const barCenter = (index: number) => 22 + index * 19.5
const barTop = (value: number) => CHART_BASE - value * 1.15

function ChartBars() {
  return (
    <div
      className="absolute inset-0 bg-[#fbfaf7] text-[#5b6672]"
      style={{ fontFamily: mangaFontFamily("en") }}
    >
      <svg viewBox="0 0 100 75" className="absolute inset-0 size-full">
        {CHART_GRID.map((value) => (
          <path
            key={value}
            d={`M12 ${barTop(value)}H93`}
            stroke={value === 0 ? "#1d2733" : "#dfe1dd"}
            strokeWidth="0.3"
          />
        ))}
        {CHART_VALUES.map((value, index) => (
          <g key={value}>
            <rect
              x={barCenter(index) - 5.6}
              y={barTop(value)}
              width="11.2"
              height={CHART_BASE - barTop(value)}
              fill={index === CHART_VALUES.length - 1 ? "#2f8f5b" : "#b4c9b6"}
            />
            <path
              d={`M${barCenter(index)} ${barTop(value) - 2}v4m-1.2 0h2.4m-2.4-4h2.4`}
              stroke="#1d2733"
              strokeWidth="0.35"
              fill="none"
            />
          </g>
        ))}
      </svg>
      {CHART_GRID.map((value) => (
        <span
          key={value}
          className="absolute left-[2cqw] w-[8cqw] -translate-y-1/2 text-right text-[3.1cqw] leading-none tabular-nums"
          style={{ top: `${barTop(value)}cqw` }}
        >
          {value}
        </span>
      ))}
    </div>
  )
}

function ChartWords({ side: { lang, text } }: { side: SampleSide<ChartText> }) {
  return (
    <div
      lang={lang}
      className="absolute inset-0 leading-tight whitespace-nowrap text-[#1d2733]"
      style={{ fontFamily: mangaFontFamily(lang) }}
    >
      <span className="absolute top-[9.2cqw] left-[6cqw] text-[4.9cqw] font-bold">
        {text.title}
      </span>
      <span className="absolute top-[16.6cqw] left-[6cqw] text-[3.1cqw] text-[#5b6672]">
        {text.subtitle}
      </span>
      {text.hours.map((hours, index) => (
        <span
          key={hours}
          className="absolute top-[65.8cqw] -translate-x-1/2 text-[3.4cqw] font-medium"
          style={{ left: `${barCenter(index)}cqw` }}
        >
          {hours}
        </span>
      ))}
      <span
        className="absolute top-[22.8cqw] -translate-x-1/2 text-[3.8cqw] font-bold text-[#1f7447]"
        style={{ left: `${barCenter(CHART_VALUES.length - 1)}cqw` }}
      >
        {text.note}
      </span>
    </div>
  )
}

/** The middles of the bubbles, in hundredths of the picture's width. */
const BUBBLES = [
  [84.1, 13.8],
  [17.3, 58.1],
] as const

function MangaWords({
  side: { lang, text },
  isOriginal = false,
}: {
  side: SampleSide<MangaText>
  isOriginal?: boolean
}) {
  const inColumns = lang === "ja" || lang.startsWith("zh")
  return (
    <div
      lang={lang}
      className={cn("absolute inset-0 text-black", inColumns ? "font-semibold" : "font-bold")}
      style={{
        fontFamily:
          isOriginal && lang === "ja"
            ? `"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif CJK JP", serif`
            : mangaFontFamily(lang),
      }}
    >
      {text.map(({ lines, size }, index) => (
        <span
          key={lines}
          className={cn(
            "absolute -translate-1/2 leading-[1.22] whitespace-pre",
            inColumns ? "[writing-mode:vertical-rl]" : "text-center",
          )}
          style={{
            left: `${BUBBLES[index]![0]}cqw`,
            top: `${BUBBLES[index]![1]}cqw`,
            fontSize: `${size}cqw`,
          }}
        >
          {lines}
        </span>
      ))}
    </div>
  )
}

/**
 * The street's signs in each language, as the advanced translation redrew them, and nothing of the
 * street: `street.webp` under them has it, and the signs in Japanese.
 */
const STREET_SIGNS: Record<SupportedUiLocale, string> = {
  en: streetEn,
  "zh-CN": streetZhCN,
  "zh-TW": streetZhTW,
  ja: streetJa,
  ko: streetKo,
  ru: streetRu,
  tr: streetTr,
  vi: streetVi,
  es: streetEs,
  az: streetAz,
}

function createSample(name: SampleName, locale: SupportedUiLocale): Sample {
  if (name === "manga") {
    const { from, to } = getMangaSides(locale)
    return {
      back: { image: mangaPicture },
      from: { drawing: <MangaWords side={from} isOriginal /> },
      to: { drawing: <MangaWords side={to} /> },
    }
  }
  if (name === "standard") {
    const { from, to } = getChartSides(locale)
    return {
      back: { drawing: <ChartBars /> },
      from: { drawing: <ChartWords side={from} /> },
      to: { drawing: <ChartWords side={to} /> },
    }
  }
  const source = sourceLocaleOf(locale)
  return {
    back: { image: streetPicture },
    from: source === "ja" ? {} : { image: STREET_SIGNS[source] },
    to: { image: STREET_SIGNS[locale] },
  }
}

/** A picture before and after its translation into the interface's language. */
export function TranslationSample({
  name,
  onUnavailable,
}: {
  name: SampleName
  /** A picture of it can't be loaded, on a page that doesn't allow it. */
  onUnavailable: () => void
}) {
  const sample = useMemo(() => createSample(name, getUiLocale()), [name])
  const [loaded, setLoaded] = useState<readonly string[]>([])
  const images = Object.values(sample).flatMap(({ image }) => image ?? [])

  const draw = ({ image, drawing }: Layer) =>
    image === undefined ? (
      drawing
    ) : (
      <img
        src={normalizeLogoUrl(image)}
        alt=""
        draggable={false}
        className="absolute inset-0 size-full max-w-none object-cover"
        onLoad={() => setLoaded((before) => [...before, image])}
        onError={onUnavailable}
      />
    )

  return (
    <Compare
      from={draw(sample.from)}
      to={draw(sample.to)}
      toName={
        name === "advanced"
          ? i18n.t("imageTranslation.kind.advanced.name")
          : i18n.t("manga.dialog.compare.translation")
      }
      ready={images.every((image) => loaded.includes(image))}
    >
      {draw(sample.back)}
    </Compare>
  )
}
