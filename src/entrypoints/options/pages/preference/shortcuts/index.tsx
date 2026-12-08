import { i18n } from "@/utils/i18n"
import { ConfigNavItem } from "../../../components/config-nav-item"
import { ConfigSection } from "../../../components/config-section"

/** The keys every feature's shortcut is recorded on, on a page of their own inside Preference. */
export function ShortcutsSection() {
  return (
    <ConfigSection title={i18n.t("options.shortcuts.title")}>
      <ConfigNavItem
        to="/preference/shortcuts"
        title={i18n.t("options.preference.shortcuts.manage")}
        description={i18n.t("options.shortcuts.pageDescription")}
      />
    </ConfigSection>
  )
}
