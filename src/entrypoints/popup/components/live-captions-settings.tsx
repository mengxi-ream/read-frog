import type {
  LiveCaptionsDisplayMode,
  LiveCaptionsSourceLanguage,
} from "@/types/config/live-captions"
import { useAtom } from "jotai"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { Switch } from "@/components/ui/base-ui/switch"
import {
  liveCaptionsDisplayModeSchema,
  liveCaptionsSourceLanguageSchema,
} from "@/types/config/live-captions"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { getLanguageName } from "@/utils/language-labels"

function languageLabel(language: LiveCaptionsSourceLanguage) {
  // The names table has Chinese only by script, and speech has none.
  return language === "zh" ? i18n.t("popup.liveCaptions.chinese") : getLanguageName(language)
}

function displayModeLabel(mode: LiveCaptionsDisplayMode) {
  return i18n.t(`options.videoSubtitles.style.displayMode.${mode}`)
}

/** What the tab speaks, and what its captions show and when. All can change while captions run. */
export function LiveCaptionsSettings() {
  const [{ sourceLanguage, displayMode, translateWhileSpeaking }, setLiveCaptions] = useAtom(
    configFieldsAtomMap.liveCaptions,
  )

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex w-full items-center gap-2">
        <Select
          value={sourceLanguage}
          onValueChange={(value) => value && void setLiveCaptions({ sourceLanguage: value })}
        >
          <SelectTrigger
            className="min-w-0 flex-1"
            aria-label={i18n.t("popup.liveCaptions.language")}
          >
            <SelectValue>{languageLabel(sourceLanguage)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {liveCaptionsSourceLanguageSchema.options.map((language) => (
                <SelectItem key={language} value={language}>
                  {languageLabel(language)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select
          value={displayMode}
          onValueChange={(value) => value && void setLiveCaptions({ displayMode: value })}
        >
          <SelectTrigger
            className="min-w-0 flex-1"
            aria-label={i18n.t("options.videoSubtitles.style.displayMode.title")}
          >
            <SelectValue>{displayModeLabel(displayMode)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {liveCaptionsDisplayModeSchema.options.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {displayModeLabel(mode)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <label className="flex w-full items-center justify-between gap-2 text-[13px] font-medium">
        {i18n.t("popup.liveCaptions.translateWhileSpeaking")}
        <Switch
          checked={translateWhileSpeaking}
          onCheckedChange={(checked) => void setLiveCaptions({ translateWhileSpeaking: checked })}
        />
      </label>
    </div>
  )
}
