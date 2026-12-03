import type { LanguageTag } from "@read-frog/definitions"
import { languageTagSchema } from "@read-frog/definitions"

/**
 * The guide page may omit or mistype the language; only a listed language may
 * reach the config. The old literal "eng" fallback silently overwrote the
 * user's configured target language on every onboarding visit.
 */
export function resolveGuideTargetLanguage(data: unknown): LanguageTag | null {
  if (typeof data !== "object" || data === null) return null
  const tag = languageTagSchema.safeParse((data as { languageTag?: unknown }).languageTag)
  return tag.success ? tag.data : null
}

/**
 * The answer to the guide page's `getTargetLanguage`. The guide reads
 * `languageTag`; guide pages from before languages were keyed by tag read
 * `targetLanguage`.
 */
export function getGuideTargetLanguageAnswer(targetCode: LanguageTag) {
  return { targetLanguage: targetCode, languageTag: targetCode }
}
