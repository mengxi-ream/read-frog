import type { Config } from "@/types/config/config"
import type { LanguageProfile } from "@/utils/text-languages/language-profile"
import { getLanguagesAround, getPageLanguages, readPageAgain } from "@/utils/content/page-language"
import { canRead, nameParts } from "@/utils/text-languages/readability"
import { cutIntoParts } from "@/utils/text-languages/text-parts"

/**
 * Why a paragraph stays as it is, or null to translate it: the person reads it already, in their
 * target language or together with the languages they told page translation to skip.
 *
 * `isAskedFor`: the person pointed at this paragraph. Nothing tells them why it stays as it is, so
 * its own words have to say that they can read it, as far as `surroundings` goes: 東京都 on a page
 * in Japanese still counts as Japanese.
 */
export async function getLanguageSkipReason(
  text: string,
  config: Config,
  isAskedFor: boolean = false,
): Promise<"targetLanguage" | "skipLanguage" | null> {
  const { enableTargetLanguageSkip, skipLanguages } = config.pageTranslation.page
  const target = enableTargetLanguageSkip ? [config.language.targetCode] : []
  const readers = [...target, ...skipLanguages]
  if (readers.length === 0) return null

  const parts = cutIntoParts(text)
  const judge = (profile: LanguageProfile, { isPartOfIt }: { isPartOfIt: boolean }) => {
    // An app's first few posts are too little to be noticed beside its menu, and text that is not
    // found may never have been read: there, the languages of the page say less about a text.
    const isNoticed = isPartOfIt && profile.hasEnoughText
    const surroundings = isAskedFor ? "ignored" : isNoticed ? "decide" : "suggest"
    const paragraph = nameParts(parts, { profile, readers, surroundings })
    if (canRead([paragraph], target)) return "targetLanguage"
    return canRead([paragraph], readers) ? "skipLanguage" : null
  }

  const page = await getPageLanguages()
  const around = await getLanguagesAround(page, text)
  if (around) return judge(around, { isPartOfIt: true })
  if (judge(page.profile, { isPartOfIt: false }) === null) return null
  // Nothing looks at a paragraph again once it is left alone. So a read from before it was there,
  // of an app that was still empty or of the page before, is not enough for that.
  const pageNow = await readPageAgain()
  const aroundNow = await getLanguagesAround(pageNow, text)
  return judge(aroundNow ?? pageNow.profile, { isPartOfIt: aroundNow !== null })
}
