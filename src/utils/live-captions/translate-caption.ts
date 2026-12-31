import type { TranslateCaptionOptions } from "./caption-pipeline"
import type { BackgroundStreamTextSerializablePayload } from "@/types/background-stream"
import type { Config } from "@/types/config/config"
import type { SubtitlesVideoContext } from "@/utils/subtitles/processor/translator"
import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"
import { getLocalConfig } from "@/utils/config/storage"
import { streamBackgroundText } from "@/utils/content-script/background-stream-client"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { resolveGlossaryTerms } from "@/utils/glossary/active-matcher"
import { prepareTranslationText } from "@/utils/host/translate/text-preparation"
import { joinPromptSections } from "@/utils/prompts/instructions"
import { getSubtitlesTranslatePrompt } from "@/utils/prompts/subtitles"
import { canProviderRefGenerateText } from "@/utils/providers/provider-ref"
import {
  normalizeSubtitlePromptContext,
  resolveSubtitlesProvider,
  translateSubtitles,
} from "@/utils/subtitles/processor/translator"
import { renderCaptionPromptBlock } from "./translation-context"

/** The languages live captions promise, as the settings name them. */
const SOURCE_LANGUAGE_TAGS = { en: "en", ja: "ja", zh: "zh-Hans" } as const

export interface CaptionSource {
  pageTitle: string
  /** What was heard, which need not be the source language in the settings. */
  language?: keyof typeof SOURCE_LANGUAGE_TAGS
}

/**
 * Translates one caption line with the subtitles provider. An AI streams its translation and is
 * given the context; a machine translator takes the text alone.
 *
 * An AI's translation is not cached: it depends on the sentences before it, so the same request
 * hardly ever comes twice, and a live session makes about one a second.
 *
 * Rejects when there is no usable provider or the request fails.
 */
export async function translateCaption(
  text: string,
  { pageTitle, language }: CaptionSource,
  { context, signal, onPartial }: TranslateCaptionOptions,
): Promise<string> {
  const preparedText = prepareTranslationText(text)
  const storedConfig = await getLocalConfig()
  if (!preparedText || !storedConfig) return ""

  const config: Config = {
    ...storedConfig,
    language: {
      ...storedConfig.language,
      sourceCode: language ? SOURCE_LANGUAGE_TAGS[language] : "auto",
    },
  }
  const videoContext: SubtitlesVideoContext = { videoTitle: pageTitle, subtitlesTextContent: "" }

  const resolution = await resolveSubtitlesProvider(config, "lineTranslation")
  if (resolution.status !== "ok" || !canProviderRefGenerateText(resolution.ref)) {
    // Also tells the viewer why there is no provider, and throws.
    const [line] = await translateSubtitles([{ text, start: 0, end: 0 }], videoContext, config)
    return line?.translation ?? ""
  }

  const { ref } = resolution
  const { targetCode } = config.language
  const { terms: glossaryTerms } = await resolveGlossaryTerms(
    preparedText,
    config.glossary.enabled,
    targetCode,
  )
  const { systemPrompt, prompt } = await getSubtitlesTranslatePrompt(
    LANGUAGE_ENGLISH_NAMES[targetCode],
    preparedText,
    { context: normalizeSubtitlePromptContext(videoContext), glossaryTerms },
  )
  const instructions = joinPromptSections(systemPrompt, renderCaptionPromptBlock(context))
  const payload: BackgroundStreamTextSerializablePayload =
    ref.kind === "system"
      ? {
          providerKind: "system",
          providerId: ref.providerId,
          builtInAiReasoning: ref.reasoning,
          requestId: getRandomUUID(),
          hostedFeature: "videoSubtitles",
          instructions,
          prompt,
        }
      : {
          providerKind: "local",
          providerId: ref.config.id,
          providerConfig: ref.config,
          instructions,
          prompt,
        }

  const { output } = await streamBackgroundText(payload, {
    signal,
    onChunk: (chunk) => onPartial?.(chunk.output.trim()),
  })
  return output.trim()
}
