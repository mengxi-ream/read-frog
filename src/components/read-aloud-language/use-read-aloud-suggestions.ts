import type { LanguageTag } from "@read-frog/definitions"
import type { TTSConfig } from "@/types/config/tts"
import type { ReadAloudOrigin } from "@/utils/read-aloud/language"
import { LANGUAGE_TAGS, resolveLanguage } from "@read-frog/definitions"
import { useAtomValue } from "jotai"
import { useEffect, useMemo, useState } from "react"
import { getDefaultTTSVoiceForLanguage } from "@/types/config/tts"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getUiLocale } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { getRecentPageLanguages, getRecentReadAloudPicks } from "@/utils/read-aloud/storage"
import { getReadAloudSuggestions } from "@/utils/read-aloud/suggestions"
import { withPageLanguage } from "./use-read-aloud-selection"

const log = createLogger("read-aloud-suggestions")

interface StoredLanguages {
  recentPicks: LanguageTag[]
  recentPageLanguages: LanguageTag[]
}

/** Languages whose voice was changed in the Text to Speech settings. */
function getVoicedLanguages(tts: TTSConfig): LanguageTag[] {
  return LANGUAGE_TAGS.filter(
    (tag) => tts.languageVoices[tag] !== getDefaultTTSVoiceForLanguage(tag),
  )
}

/**
 * The menu's suggestions for `text`, once Auto's language is known (`auto` is
 * undefined until then) and what they come from has loaded from this device:
 * null until both, so the rows do not shift as they arrive.
 */
export function useReadAloudSuggestions(
  text: string,
  auto: LanguageTag | null | undefined,
  picked: LanguageTag | null,
  origin: ReadAloudOrigin,
): LanguageTag[] | null {
  const language = useAtomValue(configFieldsAtomMap.language)
  const tts = useAtomValue(configFieldsAtomMap.tts)
  const [stored, setStored] = useState<StoredLanguages | null>(null)

  useEffect(() => {
    let current = true
    void Promise.all([getRecentReadAloudPicks(), getRecentPageLanguages()])
      .catch((error) => {
        log.warn("Failed to read the languages to suggest", { error })
        return [[], []]
      })
      .then(([recentPicks, recentPageLanguages]) => {
        if (current) setStored({ recentPicks, recentPageLanguages })
      })
    return () => {
      current = false
    }
  }, [])

  return useMemo(() => {
    if (!stored || auto === undefined) return null
    return getReadAloudSuggestions(
      text,
      { auto, picked },
      {
        ...stored,
        origin: withPageLanguage(origin),
        targetLanguage: language.targetCode,
        sourceLanguage: language.sourceCode,
        interfaceLanguage: resolveLanguage(getUiLocale()),
        voicedLanguages: getVoicedLanguages(tts),
      },
    )
  }, [stored, auto, picked, text, origin, language.targetCode, language.sourceCode, tts])
}
