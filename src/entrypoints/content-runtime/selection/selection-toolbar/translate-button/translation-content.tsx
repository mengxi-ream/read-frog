import type { LanguageTag } from "@read-frog/definitions"
import type { SourceTextEdit } from "@/components/ui/selection-popover/source-text-edit"
import type { ThinkingSnapshot } from "@/types/background-stream"
import { IconLoader2 } from "@tabler/icons-react"
import { Activity } from "react"
import { Thinking } from "@/components/thinking"
import { CopyButton } from "@/components/ui/selection-popover/copy-button"
import { EditableSelectionSource } from "@/components/ui/selection-popover/source-text-edit"
import { SpeakButton } from "@/components/ui/selection-popover/speak-button"
import { getLanguageDirectionAndLang } from "@/utils/content/language-direction"
import { cn } from "@/utils/styles/utils"

interface TranslationContentProps {
  /** The selected text, as shown and as the reader may fix it. */
  sourceEdit: SourceTextEdit
  translatedText: string | undefined
  targetLanguage: LanguageTag
  isTranslating: boolean
  thinking: ThinkingSnapshot | null
}

export function TranslationContent({
  sourceEdit,
  translatedText,
  targetLanguage,
  isTranslating,
  thinking,
}: TranslationContentProps) {
  const showLoadingIndicator = isTranslating && !thinking && !translatedText
  const showStreamingIndicator = isTranslating && !thinking && translatedText
  const { dir, lang } = getLanguageDirectionAndLang(targetLanguage)
  return (
    <div className="p-4">
      <EditableSelectionSource edit={sourceEdit} separatorClassName="mb-3" />
      <div className="space-y-2">
        {thinking && <Thinking status={thinking.status} content={thinking.text} />}
        <p
          dir={dir}
          lang={lang}
          className={cn(
            "text-sm [overflow-wrap:anywhere] break-words whitespace-pre-wrap",
            targetLanguage === "ko" && "break-keep",
          )}
        >
          {showLoadingIndicator && <IconLoader2 className="inline size-4 animate-spin" />}
          {translatedText}
          {showStreamingIndicator && " ●"}
        </p>
        <Activity mode={translatedText ? "visible" : "hidden"}>
          <div className="flex items-center gap-1">
            <CopyButton text={translatedText} />
            <SpeakButton text={translatedText} language={targetLanguage} />
          </div>
        </Activity>
      </div>
    </div>
  )
}
