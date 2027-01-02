import { IconLoader2, IconPlayerStopFilled, IconVolume } from "@tabler/icons-react"
import { useAtom, useAtomValue } from "jotai"
import { use, useRef } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { Textarea } from "@/components/ui/base-ui/textarea"
import { useTextToSpeech } from "@/hooks/use-text-to-speech"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { canWriteText } from "@/utils/read-aloud/language"
import { cn } from "@/utils/styles/utils"
import { inputTextAtom, sourceLangCodeAtom } from "../atoms"
import { TranslationHubSurfaceContext } from "../surface"
import { useRequestTranslation } from "../use-request-translation"
import { HubSelectionToolbar } from "./selection-toolbar"

/** `textareaClassName` lets a host size and pad the box, as the side panel does. */
export function TextInput({ textareaClassName }: { textareaClassName?: string } = {}) {
  const [value, setValue] = useAtom(inputTextAtom)
  const ttsConfig = useAtomValue(configFieldsAtomMap.tts)
  const sourceLanguage = useAtomValue(sourceLangCodeAtom)
  const requestTranslation = useRequestTranslation()
  const surface = use(TranslationHubSurfaceContext)
  const speech = useTextToSpeech(surface)
  const { play, stop, isFetching, isPlaying } = speech
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const bottomBarRef = useRef<HTMLDivElement>(null)

  const speechAction = isFetching
    ? "speak.fetchingAudio"
    : isPlaying
      ? "action.playing"
      : "translationHub.speakSourceText"

  const handleSpeak = () => {
    if (isFetching || isPlaying) {
      stop()
    } else if (value.trim()) {
      // The source language set here when its script can write the text: the
      // setting, which a swap fills with the old target, need not match what
      // is typed. Else detected in the text.
      void play(
        value,
        ttsConfig,
        sourceLanguage !== "auto" && canWriteText(sourceLanguage, value)
          ? { language: { language: sourceLanguage, source: "context" } }
          : undefined,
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
        ref={textareaRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={i18n.t("translationHub.inputPlaceholder")}
        className={cn("h-96 min-h-0 resize-none px-4 pt-3 pb-12 text-lg!", textareaClassName)}
        style={{ userSelect: "text" }}
      />

      <HubSelectionToolbar
        textareaRef={textareaRef}
        value={value}
        bottomBarRef={bottomBarRef}
        speech={speech}
      />

      <div ref={bottomBarRef} className="absolute right-3 bottom-3 flex items-center gap-1">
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
          <span className="ml-1.5 text-xs touch:hidden">⌘↵</span>
        </Button>
      </div>
    </div>
  )
}
