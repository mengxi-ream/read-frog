import { useAtom } from "jotai"
import { useId } from "react"
import { PlanBadge } from "@/components/badges/plan-badge"
import { UpgradePlanBadge } from "@/components/badges/upgrade-plan-badge"
import { Switch } from "@/components/ui/base-ui/switch"
import { useResolvedAccountPlan } from "@/components/user-account-menu/shared"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { ConfigItem } from "../../../components/config-item"
import { ConfigSection } from "../../../components/config-section"
import { LanguageVoiceItem } from "./language-voice-item"
import { TTSVoiceCombobox } from "./voice-combobox"

/** Which voice speaks: the one a language is read in, and the one it falls back to without a pick. */
export function VoiceSection() {
  return (
    <ConfigSection id="voice" title={i18n.t("options.tts.voice.title")}>
      <ReadFrogVoiceItem />
      <LanguageVoiceItem />
      <FallbackVoiceItem />
    </ConfigSection>
  )
}

function ReadFrogVoiceItem() {
  const [ttsConfig, setTtsConfig] = useAtom(configFieldsAtomMap.tts)
  const plan = useResolvedAccountPlan()
  const paid = plan === "pro" || plan === "ultra"
  const title = i18n.t("options.tts.voice.readFrog.title")
  const descriptionId = useId()

  return (
    <ConfigItem
      id="tts-read-frog-voice"
      title={
        <span className="inline-flex items-center gap-2">
          {title}
          {plan !== undefined && !paid ? <UpgradePlanBadge plan="pro" /> : <PlanBadge plan="pro" />}
        </span>
      }
      description={
        <span id={descriptionId}>{i18n.t("options.tts.voice.readFrog.description")}</span>
      }
    >
      <Switch
        aria-label={title}
        aria-describedby={descriptionId}
        checked={paid && ttsConfig.useReadFrogVoice}
        disabled={!paid}
        onCheckedChange={(useReadFrogVoice) => {
          void setTtsConfig({ useReadFrogVoice })
        }}
      />
    </ConfigItem>
  )
}

function FallbackVoiceItem() {
  const [ttsConfig, setTtsConfig] = useAtom(configFieldsAtomMap.tts)

  return (
    <ConfigItem
      id="tts-voice"
      title={i18n.t("options.tts.voice.fallback.title")}
      description={i18n.t("options.tts.voice.fallback.description")}
    >
      <TTSVoiceCombobox
        className="w-fit max-w-full"
        aria-label={i18n.t("options.tts.voice.fallback.title")}
        value={ttsConfig.defaultVoice}
        onValueChange={(voice) => {
          void setTtsConfig({ defaultVoice: voice })
        }}
      />
    </ConfigItem>
  )
}
