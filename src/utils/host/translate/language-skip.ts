import type { Config } from "@/types/config/config"
import type { PageLanguages } from "@/utils/content/page-language"
import { getPageLanguages, hasSeen, readPageAgain } from "@/utils/content/page-language"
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

  const parts = cutIntoParts(text)
  const judge = ({ profile }: PageLanguages) => {
    // An app's first few posts are too little to be noticed beside its menu.
    const trustsSurroundings = profile.hasEnoughText
    const paragraph = nameParts(parts, { profile, readers, trustsSurroundings })
    if (canRead([paragraph], target)) return "targetLanguage"
    return canRead([paragraph], readers) ? "skipLanguage" : null
  }

  const page = await getPageLanguages()
  const reason = judge(page)
  // Nothing looks at a paragraph again once it is left alone. So a read from before it was there,
  // of an app that was still empty or of the page before, is not enough for that.
  return reason && !hasSeen(page, text) ? judge(await readPageAgain()) : reason
}
