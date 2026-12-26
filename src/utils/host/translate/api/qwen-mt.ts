import type { LanguageTag } from "@read-frog/definitions"
import type { QwenMtProviderConfig } from "@/utils/providers/promptable-provider"
import { resolveModelId } from "@read-frog/providers"
import { getLanguageModelForConfig } from "@read-frog/providers/ai-sdk"
import { generateText } from "ai"
import { PROVIDER_ATTRIBUTION } from "@/utils/constants/providers"

// What @ai-sdk/alibaba uses when the provider has no base URL of its own.
const ALIBABA_FALLBACK_BASE_URL = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"

// Qwen-MT takes most BCP 47 tags as they are, so only the exceptions are listed.
const QWEN_MT_CODES: Partial<Record<LanguageTag, string>> = {
  "zh-Hans": "zh",
  "zh-Hant": "zh_tw",
  "pt-BR": "pt",
  "pt-PT": "pt",
  fil: "tl",
}

export async function qwenMtTranslate(
  text: string,
  targetCode: LanguageTag,
  providerConfig: QwenMtProviderConfig,
  options?: { signal?: AbortSignal },
): Promise<string> {
  // @ai-sdk/alibaba drops request fields it does not know, `translation_options` among them. The
  // OpenAI-compatible provider sends them on, to the same endpoint.
  const model = getLanguageModelForConfig(
    {
      ...providerConfig,
      provider: "openai-compatible",
      baseURL: providerConfig.baseURL || ALIBABA_FALLBACK_BASE_URL,
      model: {
        model: "use-custom-model",
        isCustomModel: true,
        customModel: resolveModelId(providerConfig.model) ?? null,
      },
    },
    PROVIDER_ATTRIBUTION,
  )

  const { text: translatedText } = await generateText({
    model,
    prompt: text,
    temperature: providerConfig.temperature,
    providerOptions: {
      openaiCompatible: {
        translation_options: {
          source_lang: "auto",
          target_lang: QWEN_MT_CODES[targetCode] ?? targetCode,
        },
      },
    },
    abortSignal: options?.signal,
    maxRetries: 0, // The request queue retries.
  })
  return translatedText
}
