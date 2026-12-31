import { i18n } from "@/utils/i18n"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { hasPage } from "../../app-sidebar/nav-items"
import { PageLayout } from "../../components/page-layout"
import { AppearanceAndLanguageSection } from "./appearance-and-language"
import { BetaExperienceSection } from "./beta-experience"
import { ConfigManagementSection } from "./config"
import { ExtensionActivationSection } from "./extension-activation"
import { ShortcutsSection } from "./shortcuts"
import { ThisPhoneSection } from "./this-phone"
import { TranslationLanguageSection } from "./translation-language"

export function PreferencePage() {
  return (
    <PageLayout
      title={i18n.t("options.preference.title")}
      description={i18n.t("options.preference.pageDescription")}
      innerClassName="flex flex-col gap-10"
    >
      {isPhoneOrTabletBrowser() && <ThisPhoneSection />}
      <AppearanceAndLanguageSection />
      <TranslationLanguageSection />
      <ExtensionActivationSection />
      {hasPage("/preference/shortcuts") && <ShortcutsSection />}
      <ConfigManagementSection />
      <BetaExperienceSection />
    </PageLayout>
  )
}
