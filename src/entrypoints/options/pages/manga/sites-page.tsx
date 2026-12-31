import type { MangaSite, MangaSiteGroup } from "./site-list"
import type { MangaSiteGroupId } from "./site-table"
import { IconExternalLink, IconSearch } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useMemo, useState } from "react"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/base-ui/input-group"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { buildFeaturebasePortalUrl } from "@/utils/featurebase"
import { i18n } from "@/utils/i18n"
import { resolveUiLocale } from "@/utils/i18n/locale-map"
import { getLanguageName } from "@/utils/language-labels"
import { cn } from "@/utils/styles/utils"
import { ConfigDetailSection } from "../../components/config-detail-section"
import { ConfigItem } from "../../components/config-item"
import { PageLayout } from "../../components/page-layout"
import { MangaAccessGate } from "./access-gate"
import { searchMangaSites } from "./site-list"
import { useMangaSites } from "./use-manga-sites"

/** Every site manga translation works on, drilled into from the manga page. */
export function MangaSitesPage() {
  return (
    <MangaAccessGate>
      <PageLayout
        title={i18n.t("options.manga.title")}
        description={i18n.t("options.manga.description")}
      >
        <ConfigDetailSection
          id="manga-sites"
          backTo="/manga"
          title={i18n.t("options.manga.sites.title")}
          contentClassName="gap-8"
        >
          <SearchableSites />
          <div className="border-t pt-6">
            <MissingSiteItem />
          </div>
        </ConfigDetailSection>
      </PageLayout>
    </MangaAccessGate>
  )
}

function SearchableSites() {
  const groups = useMangaSites()
  const [query, setQuery] = useState("")
  const found = useMemo(() => searchMangaSites(groups, query), [groups, query])
  const placeholder = i18n.t("options.manga.sites.search")

  return (
    <>
      <InputGroup>
        <InputGroupAddon>
          <IconSearch />
        </InputGroupAddon>
        <InputGroupInput
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
        />
      </InputGroup>
      {found.map((group) => (
        <SiteGroup key={group.id} group={group} />
      ))}
      {found.length === 0 && (
        <p className="text-sm text-muted-foreground">{i18n.t("options.manga.sites.noResults")}</p>
      )}
    </>
  )
}

function getGroupTitle(id: MangaSiteGroupId): string {
  switch (id) {
    case "ja":
    case "ko":
    case "en":
      return getLanguageName(id)
    default:
      return i18n.t(`options.manga.sites.groups.${id}`)
  }
}

const GRID_CLASS_NAME = "grid grid-cols-2 gap-x-6 empty:hidden @lg:grid-cols-3 @2xl:grid-cols-4"

/** The sites with a name of their own first, then those with nothing but their address. */
function SiteGroup({ group: { id, sites } }: { group: MangaSiteGroup }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-[13px] leading-[18px] text-muted-foreground tabular-nums">
        {getGroupTitle(id)} {sites.length}
      </h3>
      <div className="flex flex-col gap-3.5">
        <ul className={cn(GRID_CLASS_NAME, "gap-y-3.5")}>
          {sites
            .filter((site) => site.name !== null)
            .map((site) => (
              <SiteCell key={site.addresses[0]} site={site} />
            ))}
        </ul>
        <ul className={cn(GRID_CLASS_NAME, "gap-y-2")}>
          {sites
            .filter((site) => site.name === null)
            .map((site) => (
              <SiteCell key={site.addresses[0]} site={site} />
            ))}
        </ul>
      </div>
    </section>
  )
}

function SiteCell({ site: { name, addresses } }: { site: MangaSite }) {
  return (
    // The title has in full what the column cuts off, and every address behind the count.
    <li className="min-w-0" title={[name, ...addresses].filter(Boolean).join("\n")}>
      {name !== null && <div className="truncate text-sm leading-5 font-medium">{name}</div>}
      <div
        className={cn(
          "flex gap-1.5 text-[13px] leading-[18px]",
          name !== null && "text-muted-foreground",
        )}
      >
        <span className="truncate">{addresses[0]}</span>
        {addresses.length > 1 && (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            +{addresses.length - 1}
          </span>
        )}
      </div>
    </li>
  )
}

function MissingSiteItem() {
  const uiLanguage = useAtomValue(configFieldsAtomMap.uiLanguage)
  return (
    <ConfigItem
      title={i18n.t("options.manga.sites.missing.title")}
      description={i18n.t("options.manga.sites.missing.description")}
    >
      <a
        href={buildFeaturebasePortalUrl({
          destination: "feedback",
          locale: resolveUiLocale(uiLanguage),
        })}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
      >
        <IconExternalLink />
        {i18n.t("options.manga.sites.missing.action")}
      </a>
    </ConfigItem>
  )
}
