import type { LanguageTag } from "@read-frog/definitions"
import type { Config } from "@/types/config/config"
import { urlMatchesPattern } from "@/utils/url-pattern"

/** `pageLanguages`: every listed language the page's main language can be read as. */
export function shouldEnableAutoTranslation(
  url: string,
  pageLanguages: readonly LanguageTag[],
  config: Config,
): boolean {
  const autoTranslatePatterns = config?.pageTranslation.page.autoTranslatePatterns
  const neverAutoTranslatePatterns = config?.pageTranslation.page.neverAutoTranslatePatterns
  const autoTranslateLanguages = config?.pageTranslation.page.autoTranslateLanguages

  const doesMatchNeverTranslatePattern =
    neverAutoTranslatePatterns?.some((pattern) => urlMatchesPattern(url, pattern)) ?? false
  if (doesMatchNeverTranslatePattern) {
    return false
  }

  const doesMatchPattern =
    autoTranslatePatterns?.some((pattern) => urlMatchesPattern(url, pattern)) ?? false

  const doesMatchLanguage =
    autoTranslateLanguages?.some((language) => pageLanguages.includes(language)) ?? false

  return doesMatchPattern || doesMatchLanguage
}
