import { IconExternalLink } from "@tabler/icons-react"
import { useAtom, useAtomValue } from "jotai"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { Switch } from "@/components/ui/base-ui/switch"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getAvailableBetaFeatures } from "@/utils/beta-features"
import { buildFeaturebasePortalUrl } from "@/utils/featurebase"
import { i18n } from "@/utils/i18n"
import { resolveUiLocale } from "@/utils/i18n/locale-map"
import { cn } from "@/utils/styles/utils"
import { ConfigItem } from "../../../components/config-item"
import { ConfigSection } from "../../../components/config-section"

export function BetaExperienceSection() {
  const [betaExperience, setBetaExperience] = useAtom(configFieldsAtomMap.betaExperience)
  const availableFeatures = getAvailableBetaFeatures()

  return (
    <ConfigSection id="beta-experience" title={i18n.t("options.preference.betaExperience.title")}>
      {availableFeatures.length === 0 ? (
        <NothingInBeta />
      ) : (
        availableFeatures.map((feature) => {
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
        })
      )}
    </ConfigSection>
  )
}

function NothingInBeta() {
  const uiLanguage = useAtomValue(configFieldsAtomMap.uiLanguage)
  const locale = resolveUiLocale(uiLanguage)
  return (
    <ConfigItem
      title={i18n.t("options.preference.betaExperience.empty.title")}
      description={i18n.t("options.preference.betaExperience.empty.description")}
    >
      <a
        href={buildFeaturebasePortalUrl({ destination: "roadmap", locale })}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
      >
        <IconExternalLink />
        {i18n.t("options.helpAndCommunity.roadmap.title")}
      </a>
    </ConfigItem>
  )
}
