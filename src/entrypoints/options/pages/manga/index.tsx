import { IconGauge } from "@tabler/icons-react"
import { useAtom } from "jotai"
import { Link } from "react-router"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { useMangaUsage } from "@/hooks/use-manga-access"
import { usePatternList } from "@/hooks/use-pattern-list"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { buildSectionLink } from "../../command-palette/section-scroll"
import { ConfigItem } from "../../components/config-item"
import { ConfigNavItem } from "../../components/config-nav-item"
import { ConfigSection } from "../../components/config-section"
import { PageLayout } from "../../components/page-layout"
import { PatternsTable } from "../../components/patterns-table"
import { MangaAccessGate } from "./access-gate"
import { MangaPreview } from "./manga-preview"
import { countMangaSites } from "./site-list"
import { typedSitePattern } from "./typed-site"
import { useMangaSites } from "./use-manga-sites"

export function MangaPage() {
  return (
    <MangaAccessGate>
      <PageLayout
        title={i18n.t("options.manga.title")}
        actions={<PagesLeft />}
        description={i18n.t("options.manga.description")}
        innerClassName="flex flex-col gap-10"
      >
        <MangaPreview />
        <ConfigSection title={i18n.t("options.manga.sectionTitle")}>
          <AutoTranslateItem />
          <SupportedSitesItem />
          <ConfigNavItem
            to="/advanced/site-rules"
            title={i18n.t("options.manga.customRules.title")}
            description={i18n.t("options.manga.customRules.description")}
          />
        </ConfigSection>
      </PageLayout>
    </MangaAccessGate>
  )
}

/** What is left of the account's pages; the usage page has the rest. */
function PagesLeft() {
  const { data } = useMangaUsage()
  if (data?.kind !== "ok") return null
  const { usage } = data
  // Free's pages, and those the account was given, don't come back with the month.
  const pools = usage.pools?.length ? usage.pools : [usage]
  const areMonthly = pools.every(({ resetAt }) => resetAt !== null)
  return (
    <Link
      to={buildSectionLink("/usage", "manga-quota")}
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "tabular-nums")}
    >
      <IconGauge />
      {i18n.t(areMonthly ? "options.manga.pagesLeftThisMonth" : "options.manga.pagesLeft", [
        usage.remainingPages,
      ])}
    </Link>
  )
}

/** The sites whose manga is translated as it opens; the popup has a switch for the one it is on. */
function AutoTranslateItem() {
  const [{ autoTranslatePatterns }, setManga] = useAtom(configFieldsAtomMap.manga)
  const { addPattern, removePattern } = usePatternList(autoTranslatePatterns, (patterns) => {
    void setManga({ autoTranslatePatterns: patterns })
  })

  return (
    <ConfigItem
      id="manga-auto-translate"
      orientation="vertical"
      title={i18n.t("options.manga.autoTranslate.title")}
      description={i18n.t("options.manga.autoTranslate.description")}
    >
      <PatternsTable
        patterns={autoTranslatePatterns}
        onAddPattern={(typed) => {
          const pattern = typedSitePattern(typed)
          return pattern === null ? "notAddress" : addPattern(pattern)
        }}
        onRemovePattern={removePattern}
        placeholderText={i18n.t("options.manga.autoTranslate.placeholder")}
        tableHeaderText={i18n.t("options.manga.autoTranslate.address")}
        rowsClassName="max-h-none"
      />
    </ConfigItem>
  )
}

function SupportedSitesItem() {
  const groups = useMangaSites()
  return (
    <ConfigNavItem
      to="/manga/sites"
      title={i18n.t("options.manga.sites.title")}
      description={i18n.t("options.manga.sites.description", [countMangaSites(groups)])}
    />
  )
}
