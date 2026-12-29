import type { TTSVoice } from "@/types/config/tts"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { translateIn } from "@/utils/i18n"
import { DEFAULT_UI_LOCALE, SUPPORTED_UI_LOCALES } from "@/utils/i18n/locales"

const CHINESE_LANGUAGES = new Set(["zh", "yue", "wuu"])
const TRADITIONAL_CHINESE_REGIONS = new Set(["TW", "HK"])

function getSampleLocale(voice: TTSVoice): SupportedUiLocale {
  // "zh-TW-YunJheNeural"
  const [language = "", region = ""] = voice.split("-")
  if (CHINESE_LANGUAGES.has(language)) {
    return TRADITIONAL_CHINESE_REGIONS.has(region) ? "zh-TW" : "zh-CN"
  }
  return SUPPORTED_UI_LOCALES.find((locale) => locale === language) ?? DEFAULT_UI_LOCALE
}

/** The preview sentence in the language `voice` speaks, or in English when it isn't translated into it. */
export function getVoicePreviewSample(voice: TTSVoice): string {
  return translateIn(getSampleLocale(voice), "options.tts.voice.language.previewSample")
}
