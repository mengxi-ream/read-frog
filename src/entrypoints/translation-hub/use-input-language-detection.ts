import debounce from "debounce"
import { useAtomValue, useSetAtom } from "jotai"
import { useEffect, useMemo } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { detectLanguage } from "@/utils/content/language"
import { detectedSourceLangCodeAtom, inputTextAtom } from "./atoms"

/**
 * Keeps the detected source language in step with the input, a second after typing stops.
 * Whatever shows the source language selector runs it, once per page.
 */
export function useInputLanguageDetection() {
  const inputText = useAtomValue(inputTextAtom)
  const setDetectedSourceLangCode = useSetAtom(detectedSourceLangCodeAtom)
  const languageDetection = useAtomValue(configFieldsAtomMap.languageDetection)

  const enableLLM = languageDetection.mode === "llm"
  const debouncedDetect = useMemo(
    () =>
      debounce(async (text: string) => {
        const detected = await detectLanguage(text, {
          minLength: 1,
          enableLLM,
        })
        setDetectedSourceLangCode(detected)
      }, 1000),
    [setDetectedSourceLangCode, enableLLM],
  )

  useEffect(() => {
    void debouncedDetect(inputText)
    return () => debouncedDetect.clear()
  }, [inputText, debouncedDetect])
}
