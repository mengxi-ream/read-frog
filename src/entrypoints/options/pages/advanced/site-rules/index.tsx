import { useMangaAccess } from "@/hooks/use-manga-access"
import { i18n } from "@/utils/i18n"
import { PageLayout } from "../../../components/page-layout"
import { BuiltInRules } from "./built-in-rules"
import { UserRulesEditor } from "./user-rules-editor"

/** In Advanced and not under one kind of page: web pages and manga are both translated by them. */
export function SiteRulesPage() {
  const { allowed: mangaAllowed } = useMangaAccess()

  return (
    <PageLayout
      title={i18n.t("options.siteRules.title")}
      description={i18n.t(
        mangaAllowed ? "options.siteRules.descriptionWithManga" : "options.siteRules.description",
      )}
      innerClassName="flex flex-col gap-6"
    >
      <UserRulesEditor />
      <BuiltInRules />
    </PageLayout>
  )
}
