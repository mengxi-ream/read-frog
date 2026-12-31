import { i18n } from "@/utils/i18n"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { PageLayout } from "../../components/page-layout"
import { CacheSection } from "./cache"
import { GesturesSection } from "./gestures"
import { HoverTranslationSection } from "./hover-translation"
import { PersonalizedPromptsSection } from "./personalized-prompts"
import { PreferenceSection } from "./preference"
import { TranslationControlSection } from "./translation-control"
import { TranslationQueueSection } from "./translation-queue"
import { TranslationStyleSection } from "./translation-style"

export function TranslationPage() {
  return (
    <PageLayout
      title={i18n.t("options.translation.title")}
      description={i18n.t("options.translation.pageDescription")}
      innerClassName="flex flex-col gap-10"
    >
      <PreferenceSection />
      {isPhoneOrTabletBrowser() ? <GesturesSection /> : <HoverTranslationSection />}
      <TranslationStyleSection />
      <PersonalizedPromptsSection />
      <TranslationControlSection />
      <TranslationQueueSection />
      <CacheSection />
    </PageLayout>
  )
}
