import { i18n } from "@/utils/i18n"
import { ConfigSection } from "../../../components/config-section"
import { AnalyticsItem } from "./analytics"
import { BetaExperienceItem } from "./beta-experience"
import { SiteIntrosItem } from "./site-intros"

export function UserExperienceSection() {
  return (
    <ConfigSection title={i18n.t("options.preference.userExperience.title")}>
      <BetaExperienceItem />
      <SiteIntrosItem />
      <AnalyticsItem />
    </ConfigSection>
  )
}
