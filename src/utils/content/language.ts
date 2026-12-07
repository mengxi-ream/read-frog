import type { LanguageTag } from "@read-frog/definitions"
import type { PromptableProviderRef } from "@/utils/providers/provider-ref"
import { resolveLanguage } from "@read-frog/definitions"
import { franc } from "franc"
import { toastManager } from "@/components/ui/base-ui/toast"
import { getLocalConfig } from "@/utils/config/storage"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { logInAction } from "@/utils/error-action"
import { getErrorActionToastProps } from "@/utils/error-action-toast"
import { getBuiltInAiRefusalKind } from "@/utils/hosted-ai/refusal"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import {
  getLanguageDetectionSystemPrompt,
  parseDetectedLanguageCode,
} from "@/utils/prompts/language-detection"
import {
  HostedAiProviderUnavailableError,
  serializeProviderRef,
} from "@/utils/providers/provider-ref"
import {
  isUsableProviderRef,
  resolveProviderRefForCapability,
} from "@/utils/providers/provider-registry"
import { cleanText } from "./utils"

const log = createLogger("content/language")

const DEFAULT_MIN_LENGTH = 10
const DEFAULT_MAX_LENGTH_FOR_LLM = 500
const LLM_DETECTION_FALLBACK_TOAST_ID = "llm-detection-fallback"

export type DetectionSource = "llm" | "franc" | "fallback"

export interface DetectLanguageOptions {
  /** Minimum text length to attempt detection (default: 10) */
  minLength?: number
  /** Enable LLM detection */
  enableLLM?: boolean
  /** Use a speaking-specific warning when LLM voice detection falls back. */
  llmFallbackToastContext?: "speak"
  /** Provider to run LLM detection on; resolved from config when omitted. */
  providerRef?: PromptableProviderRef
  /** Max text length for LLM detection (default: 500) */
  maxLengthForLLM?: number
}

export interface DetectLanguageResult {
  code: LanguageTag | "und"
  source: DetectionSource
}

/**
 * Detect language of text using franc, with optional LLM enhancement.
 * Returns both the detected code and the detection source.
 * @param text - Text to detect language for
 * @param options - Detection options
 * @returns Detection result with code and source
 */
export async function detectLanguageWithSource(
  text: string,
  options?: DetectLanguageOptions,
): Promise<DetectLanguageResult> {
  const trimmedText = text.trim()
  const minLength = options?.minLength ?? DEFAULT_MIN_LENGTH

  if (trimmedText.length < minLength) {
    return { code: "und", source: "fallback" }
  }

  // Try LLM detection first if enabled
  if (options?.enableLLM) {
    try {
      const maxLength = options.maxLengthForLLM ?? DEFAULT_MAX_LENGTH_FOR_LLM
      const textForLLM = cleanText(trimmedText, maxLength)
      const llmResult = await detectLanguageWithLLM(textForLLM, options?.providerRef)
      if (llmResult && llmResult !== "und") {
        return { code: llmResult, source: "llm" }
      }
    } catch (error) {
      log.warn("LLM detection failed, falling back to franc", { error })
      const isSpeaking = options.llmFallbackToastContext === "speak"
      // A guest may pick a Built-in model for detection, and the run then asks
      // them to log in, as every other feature does. Settings lists that model
      // as available, so pointing there would not help.
      const logIn = getBuiltInAiRefusalKind(error) === "logIn" ? logInAction() : undefined
      toastManager.add({
        type: "warning",
        title: isSpeaking
          ? i18n.t("speak.languageDetectionFallback")
          : error instanceof HostedAiProviderUnavailableError
            ? error.message
            : i18n.t("languageDetection.llmFailed"),
        description: isSpeaking
          ? i18n.t(
              logIn ? "hostedAi.builtInAiPrompt.logInTitle" : "speak.languageDetectionSettingsHint",
            )
          : undefined,
        id: LLM_DETECTION_FALLBACK_TOAST_ID,
        ...(logIn && {
          actionProps: getErrorActionToastProps(logIn, LLM_DETECTION_FALLBACK_TOAST_ID),
        }),
      })
    }
  }

  // Fallback to franc
  const francResult = franc(trimmedText)
  if (francResult === "und") {
    return { code: "und", source: "fallback" }
  }

  // franc answers in ISO 639-3 (`cmn`, `por`, `als`). This is the only place
  // that code is read; from here on the language is a BCP 47 tag.
  const francLanguage = resolveLanguage(francResult)
  if (!francLanguage) {
    return { code: "und", source: "fallback" }
  }

  return { code: francLanguage, source: "franc" }
}

/**
 * Detect language of text using franc, with optional LLM enhancement.
 * @param text - Text to detect language for
 * @param options - Detection options
 * @returns Detected language code or null if detection failed
 */
export async function detectLanguage(
  text: string,
  options?: DetectLanguageOptions,
): Promise<LanguageTag | null> {
  const result = await detectLanguageWithSource(text, options)
  return result.code === "und" ? null : result.code
}

/**
 * Detect language using LLM with retry logic
 * @param text - Text to analyze (caller is responsible for combining title and content)
 * @param providerRef - Optional provider ref (resolved from global config when omitted)
 * @returns ISO 639-3 language code or null if all attempts fail (null = no LLM provider or all attempts failed)
 */
export async function detectLanguageWithLLM(
  text: string,
  providerRef?: PromptableProviderRef,
): Promise<LanguageTag | "und" | null> {
  const MAX_ATTEMPTS = 3 // 1 original + 2 retries

  if (!text.trim()) {
    log.warn("No text provided for language detection")
    return null
  }

  // Use the passed ref or resolve one from config. Resolving goes through the
  // capability registry rather than providersConfig directly, so Built-in AI —
  // which is never a row in providersConfig — is reachable here.
  let ref: PromptableProviderRef | undefined = providerRef

  if (!ref) {
    try {
      const globalConfig = await getLocalConfig()
      if (!globalConfig) {
        log.warn("No config found for language detection")
        return null
      }
      const ldProviderId = globalConfig.languageDetection.providerId
      if (!ldProviderId) {
        log.info("No provider configured for language detection")
        return null
      }
      const resolved = resolveProviderRefForCapability(
        "languageDetection",
        globalConfig.providersConfig,
        ldProviderId,
      )
      // Missing, turned off, or unable to detect: detection falls back to the
      // basic one.
      if (!isUsableProviderRef(resolved)) {
        log.info("Provider cannot run language detection", { providerId: ldProviderId })
        return null
      }
      ref = await serializeProviderRef(resolved, "languageDetection")
    } catch (error) {
      // Everything above returns null for "no LLM detection is configured",
      // which the caller reads as a legal state and quietly resolves with
      // franc. A plan or quota denial is not that state — collapsing it into
      // the same null is what made the caller's `languageDetection.llmFailed`
      // toast unreachable, so a user who turned LLM detection on and can never
      // run it was told nothing at all.
      if (error instanceof HostedAiProviderUnavailableError) {
        throw error
      }
      log.error("Failed to resolve the language detection provider", { error })
      return null
    }
  }

  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        // A fresh request id per attempt: an unparseable answer means the call
        // must actually be re-run, and reusing the hosted idempotency key
        // would replay the same bad response instead.
        const response = await sendMessage("backgroundGenerateText", {
          providerRef: ref,
          hostedFeature: "languageDetection",
          // One block: the system prompt never changes, so a BYOK Claude
          // request caches it for the next detection (see `InstructionBlocks`).
          instructions: [getLanguageDetectionSystemPrompt()],
          prompt: text,
          requestId: getRandomUUID(),
          maxRetries: 0,
          builtInAiDiagnostics: { contextChars: 0, contentChars: text.length, meta: { v: 1 } },
        })
        const detectedCode = parseDetectedLanguageCode(response.text)

        if (detectedCode) {
          log.debug("LLM language detection succeeded", { attempt, detectedCode })
          return detectedCode
        }
        log.warn("LLM returned an invalid language code", { attempt, text: response.text })
      } catch (error) {
        log.warn("LLM language detection attempt failed", { attempt, error })
      }

      if (attempt === MAX_ATTEMPTS) {
        log.warn("All LLM language detection attempts failed")
        return null
      }
    }
  } catch (error) {
    log.error("Language detection failed", { error })
    return null
  }

  return null
}
