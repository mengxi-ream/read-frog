import { useAtomValue, useSetAtom } from "jotai"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { DEFAULT_TRANSLATE_PROMPT_ID } from "@/utils/constants/prompt"
import { sourceLangCodeAtom, targetLangCodeAtom, translateRequestAtom } from "./atoms"
import { getHubPromptConfig } from "./prompt"

/**
 * Sends text to every selected card, with the hub's current languages and prompt. Text that
 * is only whitespace sends nothing.
 */
export function useRequestTranslation() {
  const sourceLangCode = useAtomValue(sourceLangCodeAtom)
  const targetLangCode = useAtomValue(targetLangCodeAtom)
  const hubConfig = useAtomValue(configFieldsAtomMap.translationHub)
  const pageTranslation = useAtomValue(configFieldsAtomMap.pageTranslation)
  const setTranslateRequest = useSetAtom(translateRequestAtom)

  return (text: string) => {
    if (!text.trim()) return
    setTranslateRequest({
      inputText: text,
      sourceLanguage: sourceLangCode,
      targetLanguage: targetLangCode,
      timestamp: Date.now(),
      promptConfig: getHubPromptConfig(
        hubConfig.promptId ??
          pageTranslation.customPromptsConfig.promptId ??
          DEFAULT_TRANSLATE_PROMPT_ID,
        pageTranslation.customPromptsConfig,
      ),
    })
  }
}
