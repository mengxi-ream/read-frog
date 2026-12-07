import { IconLoader2, IconPlayerStopFilled, IconVolume } from "@tabler/icons-react"
import { useAtom, useAtomValue } from "jotai"
import { use } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { Textarea } from "@/components/ui/base-ui/textarea"
import { useTextToSpeech } from "@/hooks/use-text-to-speech"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { inputTextAtom, sourceLangCodeAtom } from "../atoms"
import { TranslationHubSurfaceContext } from "../surface"
import { useRequestTranslation } from "../use-request-translation"

/** `textareaClassName` lets a host size and pad the box, as the side panel does. */
export function TextInput({ textareaClassName }: { textareaClassName?: string } = {}) {
  const [value, setValue] = useAtom(inputTextAtom)
  const ttsConfig = useAtomValue(configFieldsAtomMap.tts)
  const sourceLanguage = useAtomValue(sourceLangCodeAtom)
  const requestTranslation = useRequestTranslation()
  const surface = use(TranslationHubSurfaceContext)
  const { play, stop, isFetching, isPlaying } = useTextToSpeech(surface)

  const speechAction = isFetching
    ? "speak.fetchingAudio"
    : isPlaying
      ? "action.playing"
      : "translationHub.speakSourceText"

  const handleSpeak = () => {
    if (isFetching || isPlaying) {
      stop()
    } else if (value.trim()) {
      // The source language picked here, else detected in the text.
      void play(
        value,
        ttsConfig,
        sourceLanguage === "auto"
          ? undefined
          : { language: { language: sourceLanguage, source: "context" } },
      ).catch(() => {})
    }
  }

  const handleTranslate = () => requestTranslation(value)

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      handleTranslate()
    }
  }

  return (
    <div className="relative">
      <Textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={i18n.t("translationHub.inputPlaceholder")}
        className={cn("h-96 min-h-0 resize-none px-4 pt-3 pb-12 text-lg!", textareaClassName)}
        style={{ userSelect: "text" }}
      />

      <div className="absolute right-3 bottom-3 flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={handleSpeak}
          disabled={!value.trim() && !isFetching && !isPlaying}
          title={i18n.t(speechAction)}
          aria-label={i18n.t(speechAction)}
        >
          {isFetching ? (
            <IconLoader2 className="size-3.5 animate-spin" />
          ) : isPlaying ? (
            <IconPlayerStopFilled className="size-3.5" />
          ) : (
            <IconVolume className="size-3.5" />
          )}
        </Button>
        <Button onClick={handleTranslate} disabled={!value.trim()} size="sm">
          {i18n.t("translationHub.translate")}
          <span className="ml-1.5 text-xs">⌘↵</span>
        </Button>
      </div>
    </div>
  )
}
