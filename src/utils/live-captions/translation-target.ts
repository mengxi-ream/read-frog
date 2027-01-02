import type { LanguageTag } from "@read-frog/definitions"

/**
 * The code the server takes for the language to translate into. Undefined where it has none that
 * is right: its speech service knows one Chinese, which comes in simplified characters.
 */
export function getServerTranslationTarget(tag: LanguageTag): string | undefined {
  const [language, ...subtags] = tag.split("-")
  if (language === "zh" && subtags.some((subtag) => ["Hant", "TW", "HK"].includes(subtag))) {
    return undefined
  }
  return language?.length === 2 ? language : undefined
}
