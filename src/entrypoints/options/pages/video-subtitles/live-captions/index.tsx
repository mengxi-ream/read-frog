import type { LiveCaptionsDisplayMode } from "@/types/config/live-captions"
import { useAtom } from "jotai"
import ProviderSelector from "@/components/llm-providers/provider-selector"
import { SetApiKeyWarning } from "@/components/llm-providers/set-api-key-warning"
import { useFeatureProvider } from "@/components/llm-providers/use-feature-providers"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { Switch } from "@/components/ui/base-ui/switch"
import { liveCaptionsDisplayModeSchema } from "@/types/config/live-captions"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { HAS_LIVE_CAPTIONS } from "@/utils/live-captions/support"
import { ConfigItem } from "../../../components/config-item"
import { ConfigSection } from "../../../components/config-section"
import { SELECT_CONTENT_PROPS } from "../../../components/select-content-props"

/**
 * Everything about live captions that is set once: the popup only starts and stops them. The
 * translation provider is the video subtitles' own, so changing it here changes it there.
 */
export function LiveCaptionsSection() {
  const [{ displayMode, translateWhileSpeaking }, setLiveCaptions] = useAtom(
    configFieldsAtomMap.liveCaptions,
  )
  const { providers, providerId, providerConfig, setProviderId } =
    useFeatureProvider("videoSubtitles")

  if (!HAS_LIVE_CAPTIONS) return null

  const modes = liveCaptionsDisplayModeSchema.options.map((mode) => ({
    value: mode,
    label: i18n.t(`options.videoSubtitles.style.displayMode.${mode}`),
  })) satisfies Array<{ value: LiveCaptionsDisplayMode; label: string }>
  const displayModeTitle = i18n.t("options.videoSubtitles.style.displayMode.title")

  return (
    <ConfigSection id="live-captions" title={i18n.t("options.videoSubtitles.liveCaptions.title")}>
      <ConfigItem
        id="live-captions-display-mode"
        title={displayModeTitle}
        description={i18n.t("options.videoSubtitles.liveCaptions.displayModeDescription")}
      >
        <Select
          items={modes}
          value={displayMode}
          onValueChange={(value) => value && void setLiveCaptions({ displayMode: value })}
        >
          <SelectTrigger size="sm" aria-label={displayModeTitle}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent {...SELECT_CONTENT_PROPS}>
            <SelectGroup>
              {modes.map((mode) => (
                <SelectItem key={mode.value} value={mode.value}>
                  {mode.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </ConfigItem>
      <ConfigItem
        id="live-captions-provider"
        title={
          <span className="flex flex-wrap items-center gap-2">
            {i18n.t("options.videoSubtitles.liveCaptions.provider.title")}
            <SetApiKeyWarning providerConfig={providerConfig} />
          </span>
        }
        description={i18n.t("options.videoSubtitles.liveCaptions.provider.description")}
      >
        <ProviderSelector
          providers={providers}
          value={providerId}
          onChange={setProviderId}
          triggerSize="sm"
          selectContentProps={SELECT_CONTENT_PROPS}
        />
      </ConfigItem>
      <ConfigItem
        id="live-captions-translate-while-speaking"
        title={i18n.t("options.videoSubtitles.liveCaptions.translateWhileSpeaking.title")}
        description={i18n.t(
          "options.videoSubtitles.liveCaptions.translateWhileSpeaking.description",
        )}
      >
        <Switch
          checked={translateWhileSpeaking}
          onCheckedChange={(checked) => void setLiveCaptions({ translateWhileSpeaking: checked })}
        />
      </ConfigItem>
    </ConfigSection>
  )
}
