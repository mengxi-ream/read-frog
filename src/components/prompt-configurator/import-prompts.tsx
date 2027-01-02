import type { PromptConfigList } from "./utils/prompt-file"
import { useAtom } from "jotai"
import { useRef } from "react"
import { ImportFileButton } from "@/components/import-file-button"
import { anchoredToastManager } from "@/components/ui/base-ui/toast"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { i18n } from "@/utils/i18n"
import { usePromptAtoms } from "./context"
import { analysisJSONFile } from "./utils/prompt-file"

export function ImportPrompts() {
  const promptAtoms = usePromptAtoms()
  const [config, setConfig] = useAtom(promptAtoms.config)
  const importButtonRef = useRef<HTMLButtonElement>(null)

  const injectPrompts = (list: PromptConfigList) => {
    const originPatterns = config.patterns
    const patterns = list.map((item) => ({
      ...item,
      id: getRandomUUID(),
      // Backwards compatibility: add systemPrompt if missing from imported file
      systemPrompt: item.systemPrompt ?? "",
    }))

    setConfig({
      ...config,
      patterns: [...originPatterns, ...patterns],
    })
  }

  const importPrompts = async (file: File) => {
    try {
      const promptConfig = await analysisJSONFile(file)
      injectPrompts(promptConfig)
      if (importButtonRef.current) {
        anchoredToastManager.add({
          data: { tooltipStyle: true },
          id: "prompt-import-feedback",
          positionerProps: {
            anchor: importButtonRef.current,
            sideOffset: 6,
          },
          title: `${i18n.t("options.translation.personalizedPrompts.importSuccess")} !`,
        })
      }
    } catch (error) {
      if (importButtonRef.current) {
        anchoredToastManager.add({
          id: "prompt-import-feedback",
          positionerProps: {
            anchor: importButtonRef.current,
            sideOffset: 6,
          },
          type: "error",
          title: error instanceof Error ? error.message : "Something went error when importing",
        })
      }
    }
  }

  return (
    <ImportFileButton
      ref={importButtonRef}
      className="gap-2 px-3"
      accept=".json"
      onFile={(file) => void importPrompts(file)}
    >
      {i18n.t("options.translation.personalizedPrompts.import")}
    </ImportFileButton>
  )
}
