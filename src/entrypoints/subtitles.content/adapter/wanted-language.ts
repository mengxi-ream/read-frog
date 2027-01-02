import type { WantedLanguage } from "@/utils/subtitles/fetchers/wanted-tracks"
import { getLocalConfig } from "@/utils/config/storage"
import { canReadCaptions } from "@/utils/text-languages/captions"

/** The target language, for a reader who prefers a video's own subtitles in it to a translation. */
export async function getWantedLanguage(): Promise<WantedLanguage | null> {
  const config = await getLocalConfig()
  if (!config?.videoSubtitles.preferTargetLanguageTrack) return null
  const tag = config.language.targetCode
  return { tag, isLanguageOf: (captions, label) => canReadCaptions(captions, label, [tag]) }
}
