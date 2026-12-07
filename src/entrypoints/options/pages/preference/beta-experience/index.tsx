import { useAtom } from "jotai"
import { Switch } from "@/components/ui/base-ui/switch"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getAvailableBetaFeatures } from "@/utils/beta-features"
import { i18n } from "@/utils/i18n"
import { ConfigItem } from "../../../components/config-item"
import { ConfigSection } from "../../../components/config-section"

export function BetaExperienceSection() {
  const [betaExperience, setBetaExperience] = useAtom(configFieldsAtomMap.betaExperience)
  const availableFeatures = getAvailableBetaFeatures()

  if (availableFeatures.length === 0) {
    return null
  }

  return (
    <ConfigSection id="beta-experience" title={i18n.t("options.preference.betaExperience.title")}>
      {availableFeatures.map((feature) => {
        const title = i18n.t(feature.titleKey)
        return (
          <ConfigItem
            key={feature.id}
            id={feature.sectionId}
            title={title}
            description={i18n.t(feature.descriptionKey)}
          >
            <Switch
              aria-label={title}
              checked={betaExperience[feature.id]}
              onCheckedChange={(checked) => {
                void setBetaExperience({ [feature.id]: checked })
              }}
            />
          </ConfigItem>
        )
      })}
    </ConfigSection>
  )
}
