import type { ProviderConfig } from "@read-frog/providers"
import type { PromptResolver } from "./api/ai"
import type { Config } from "@/types/config/config"
import type { TranslationTextFormat } from "@/types/config/translate"
import type { MatchedTerm } from "@/utils/glossary/types"
import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"
import { isLLMProviderConfig, isNonAPIProvider, isPureAPIProvider } from "@read-frog/providers"
import {
  deeplTranslate,
  deeplxTranslate,
  googleTranslate,
  microsoftTranslate,
  normalizeTranslationOutput,
  toGoogleLanguageCode,
  toGoogleSourceCode,
  toMicrosoftLanguageCode,
  toMicrosoftSourceCode,
} from "@read-frog/providers/translate"
import { isQwenMtProviderConfig } from "@/utils/providers/promptable-provider"
import { aiTranslate } from "./api/ai"
import { qwenMtTranslate } from "./api/qwen-mt"
import { prepareTranslationText } from "./text-preparation"

export async function executeTranslate<TContext>(
  text: string,
  langConfig: Config["language"],
  providerConfig: ProviderConfig,
  promptResolver: PromptResolver<TContext>,
  options?: {
    isBatch?: boolean
    context?: TContext
    textFormat?: TranslationTextFormat
    // Only Google needs protection: its translateHtml transport collapses
    // "\n" as HTML whitespace. Microsoft preserves newlines in both textTypes
    // (live-verified); LLM prompts already mandate format preservation.
    preserveLineBreaks?: boolean
    signal?: AbortSignal
    glossaryTerms?: readonly MatchedTerm[]
  },
) {
  const preparedText = prepareTranslationText(text)
  if (preparedText === "") {
    return ""
  }

  const { provider } = providerConfig
  let translatedText = ""

  if (isNonAPIProvider(provider)) {
    const google = provider === "google-translate"
    const sourceLang = (google ? toGoogleSourceCode : toMicrosoftSourceCode)(langConfig.sourceCode)
    const targetLang = (google ? toGoogleLanguageCode : toMicrosoftLanguageCode)(
      langConfig.targetCode,
    )
    if (provider === "google-translate") {
      translatedText = await googleTranslate(preparedText, sourceLang, targetLang, {
        textFormat: options?.textFormat,
        preserveLineBreaks: options?.preserveLineBreaks,
        signal: options?.signal,
      })
    } else if (provider === "microsoft-translate") {
      translatedText = await microsoftTranslate(preparedText, sourceLang, targetLang, {
        textFormat: options?.textFormat,
        signal: options?.signal,
      })
    }
  } else if (isPureAPIProvider(provider)) {
    const { sourceCode, targetCode } = langConfig
    if (provider === "deeplx") {
      translatedText = await deeplxTranslate(preparedText, sourceCode, targetCode, providerConfig, {
        textFormat: options?.textFormat,
        signal: options?.signal,
      })
    } else if (provider === "deepl") {
      translatedText = await deeplTranslate(text, sourceCode, targetCode, providerConfig, {
        textFormat: options?.textFormat,
        signal: options?.signal,
      })
    }
  } else if (isQwenMtProviderConfig(providerConfig)) {
    translatedText = await qwenMtTranslate(preparedText, langConfig.targetCode, providerConfig, {
      signal: options?.signal,
    })
  } else if (isLLMProviderConfig(providerConfig)) {
    const targetLangName = LANGUAGE_ENGLISH_NAMES[langConfig.targetCode]
    translatedText = await aiTranslate(
      preparedText,
      targetLangName,
      providerConfig,
      promptResolver,
      options,
    )
  } else {
    throw new Error(`Unknown provider: ${provider}`)
  }

  return normalizeTranslationOutput(providerConfig, translatedText).trim()
}
