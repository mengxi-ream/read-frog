import { useAtom } from "jotai"
import { useLocation } from "react-router"
import { Switch } from "@/components/ui/base-ui/switch"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { SITE_INTROS_SECTION_ID } from "@/utils/navigation"
import { cn } from "@/utils/styles/utils"
import { getSectionIdFromSearch } from "../../../command-palette/section-scroll"
import { ConfigItem } from "../../../components/config-item"

/** The switch for the cards on websites. Their "Hide tips" leads here, to turn them off. */
export function SiteIntrosItem() {
  const [siteIntros, setSiteIntros] = useAtom(configFieldsAtomMap.siteIntros)
  const { search } = useLocation()
  // Lit up when a card's link pointed here, like a simple mode row a link points at.
  const targeted = getSectionIdFromSearch(search) === SITE_INTROS_SECTION_ID

  return (
    <ConfigItem
      id={SITE_INTROS_SECTION_ID}
      title={i18n.t("options.preference.userExperience.siteIntros.title")}
      description={i18n.t("options.preference.userExperience.siteIntros.description")}
      className={cn(
        "scroll-mt-8 rounded-sm transition-colors",
        targeted && "bg-accent/8 outline-8 outline-accent/8",
      )}
    >
      <Switch
        checked={siteIntros.enabled}
        aria-label={i18n.t("options.preference.userExperience.siteIntros.title")}
        onCheckedChange={(checked) => {
          void setSiteIntros({ enabled: checked })
        }}
      />
    </ConfigItem>
  )
}
