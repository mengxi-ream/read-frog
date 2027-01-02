import type { WordCut } from "./segmentation-answer"
import type { AiSegmentationUse } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import { getLocalConfig } from "@/utils/config/storage"
import { sendMessage } from "@/utils/message"
import { isSubtitlesProviderAi, resolveSubtitlesProvider } from "./translator"

export function getAiSegmentationUse(config: Config): AiSegmentationUse {
  return isSubtitlesProviderAi(config) ? config.videoSubtitles.aiSegmentation : "no_ai"
}

/** Whether AI segmentation is on and the subtitles provider is an AI that can do it. */
export function canAskAiForSentences(config: Config | null): boolean {
  return (
    config !== null &&
    isSubtitlesProviderAi(config) &&
    config.videoSubtitles.aiSegmentation !== "off"
  )
}

/**
 * Where the sentences of these words end, and where a long one may be broken, asked of the AI
 * subtitles are translated with. Throws without a word to the reader: the captions are then cut by
 * our own rules, and translation says itself why it cannot run.
 */
export async function askAiForSentences(words: string[]): Promise<WordCut[]> {
  const config = await getLocalConfig()
  const resolution = config && (await resolveSubtitlesProvider(config, "segmentation"))
  if (resolution?.status !== "ok") {
    throw new Error("There is no AI to segment the subtitles with")
  }
  return sendMessage("aiSegmentSubtitles", { words, providerRef: resolution.ref })
}
