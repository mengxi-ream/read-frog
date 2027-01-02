import type { Config } from "@/types/config/config"
import { getPageLanguages } from "@/utils/content/page-language"
import { canRead, nameParts } from "@/utils/text-languages/readability"
import { cutIntoParts } from "@/utils/text-languages/text-parts"

/**
 * Why a paragraph stays as it is, or null to translate it: the person reads it already, in their
 * target language or together with the languages they told page translation to skip.
 */
export async function getLanguageSkipReason(
  text: string,
  config: Config,
): Promise<"targetLanguage" | "skipLanguage" | null> {
  const { enableTargetLanguageSkip, skipLanguages } = config.pageTranslation.page
  const target = enableTargetLanguageSkip ? [config.language.targetCode] : []
  const readers = [...target, ...skipLanguages]
  if (readers.length === 0) return null

  const paragraph = nameParts(cutIntoParts(text), { profile: await getPageLanguages(), readers })
  if (canRead([paragraph], target)) return "targetLanguage"
  return canRead([paragraph], readers) ? "skipLanguage" : null
}
