import type { LanguageTag } from "@read-frog/definitions"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { getUiLocale } from "@/utils/i18n"

/**
 * The video in the Chat page's preview and what Chat says it is about. The video is in English, or
 * in French for an English UI (see preview-passage.ts); the rest is in the UI's language.
 */
export interface PreviewVideo {
  lang: LanguageTag
  title: string
  /** The subtitle on screen, and its translation. Each has one line of the player. */
  subtitle: string
  subtitleTranslation: string
  /** Chat's summary: where in the video, and what it says there. Each has one line of the panel. */
  points: readonly [PreviewPoint, PreviewPoint, PreviewPoint]
}

interface PreviewPoint {
  time: string
  text: string
}

function points(texts: readonly [string, string, string]): PreviewVideo["points"] {
  return [
    { time: "0:35", text: texts[0] },
    { time: "2:10", text: texts[1] },
    { time: "4:48", text: texts[2] },
  ]
}

function englishVideo(
  subtitleTranslation: string,
  texts: readonly [string, string, string],
): PreviewVideo {
  return {
    lang: "en",
    title: "Polar bears and the melting ice",
    subtitle: "Sea ice is where polar bears hunt for seals.",
    subtitleTranslation,
    points: points(texts),
  }
}

export const PREVIEW_VIDEOS: Record<SupportedUiLocale, PreviewVideo> = {
  en: {
    lang: "fr",
    title: "Les ours polaires et la banquise",
    subtitle: "Les ours polaires chassent sur la banquise.",
    subtitleTranslation: "Polar bears hunt on the sea ice.",
    points: points([
      "Sea ice is where they hunt seals",
      "It melts earlier, so they go hungry",
      "Some now look for food on land",
    ]),
  },
  "zh-CN": englishVideo("海冰是北极熊捕猎海豹的地方。", [
    "海冰是北极熊捕海豹的地方",
    "冰化得早，它们要饿得更久",
    "有些熊开始上岸找吃的",
  ]),
  "zh-TW": englishVideo("海冰是北極熊獵捕海豹的地方。", [
    "海冰是北極熊獵捕海豹的地方",
    "冰融得早，牠們要餓得更久",
    "有些熊開始上岸找食物",
  ]),
  ja: englishVideo("海氷はホッキョクグマの狩り場です。", [
    "海氷はアザラシを狩る場所",
    "氷が早く解け、空腹の時期が延びる",
    "陸でエサを探すクマも出てきた",
  ]),
  ko: englishVideo("북극곰은 해빙 위에서 물범을 사냥합니다.", [
    "해빙은 물범을 사냥하는 곳",
    "얼음이 일찍 녹아 더 오래 굶음",
    "육지에서 먹이를 찾는 곰도 있음",
  ]),
  ru: englishVideo("Белые медведи охотятся на морском льду.", [
    "На льду медведи ловят тюленей",
    "Лёд тает раньше, и они голодают",
    "Некоторые ищут еду на суше",
  ]),
  tr: englishVideo("Kutup ayıları fokları deniz buzunda avlar.", [
    "Fokları deniz buzunda avlıyorlar",
    "Buz erken eriyor, daha uzun aç kalıyorlar",
    "Bazıları karada yiyecek arıyor",
  ]),
  vi: englishVideo("Gấu Bắc Cực săn hải cẩu trên băng biển.", [
    "Băng biển là nơi chúng săn hải cẩu",
    "Băng tan sớm hơn, chúng đói lâu hơn",
    "Một số con lên bờ tìm thức ăn",
  ]),
  es: englishVideo("El oso polar caza focas sobre el hielo marino.", [
    "Cazan focas sobre el hielo marino",
    "Se derrite antes y pasan más hambre",
    "Algunos ya buscan comida en tierra",
  ]),
  az: englishVideo("Ağ ayılar suitiləri dəniz buzunda ovlayır.", [
    "Suitiləri dəniz buzunda ovlayırlar",
    "Buz tez əriyir, daha çox ac qalırlar",
    "Bəziləri quruda yemək axtarır",
  ]),
}

export function getPreviewVideo(): PreviewVideo {
  return PREVIEW_VIDEOS[getUiLocale()]
}
