import type { MangaSiteGroupId } from "./site-table"
import type { SiteRule } from "@/types/config/site-rules"
import { urlMatchesPattern } from "@/utils/url-pattern"
import { MANGA_SITE_GROUPS, MANGA_SITES, UNLISTED_ADDRESSES } from "./site-table"

export interface MangaSite {
  /** What the site calls itself; null where its address is all there is to call it. */
  name: string | null
  /**
   * As a reader knows them: no scheme, path or `www.`, and `m.` only where the rules are for the
   * mobile site alone. A `*` stands for any text.
   */
  addresses: string[]
}

export interface MangaSiteGroup {
  id: MangaSiteGroupId
  sites: MangaSite[]
}

const MOBILE = /^(?:m|mobile)\./

/** The address a reader knows a pattern's site by, or the one in what they typed or pasted. */
function toAddress(pattern: string): string {
  const [host = ""] = pattern.replace(/^.*?:\/\//, "").split("/", 1)
  return host.replace(/^(?:\*\.?|www\d?\.)+(?=[^.]+\.)/, "")
}

/** The addresses `rules` translate manga on, with a mobile site only where its desktop one isn't. */
export function getMangaAddresses(rules: readonly SiteRule[]): Set<string> {
  const addresses = new Set(
    rules.flatMap((rule) => (rule.manga ? rule.matches : [])).map((match) => toAddress(match)),
  )
  for (const address of addresses) {
    if (MOBILE.test(address) && addresses.has(address.replace(MOBILE, ""))) {
      addresses.delete(address)
    }
  }
  return addresses
}

/**
 * The sites `rules` translate manga on, by language. Rules are updated between releases: a site
 * that lost its rule isn't listed, and one that got a rule since is among the others by its address.
 */
export function listMangaSites(rules: readonly SiteRule[]): MangaSiteGroup[] {
  const covered = getMangaAddresses(rules)
  const groups = MANGA_SITE_GROUPS.map((id): MangaSiteGroup => ({
    id,
    sites: MANGA_SITES[id].flatMap(([name, ...all]) => {
      const addresses = all.filter((address) => covered.has(address))
      return addresses.length > 0 ? [{ name, addresses }] : []
    }),
  }))
  const known = new Set([
    ...UNLISTED_ADDRESSES,
    ...groups.flatMap(({ sites }) => sites.flatMap(({ addresses }) => addresses)),
  ])
  const unknown = [...covered].filter((address) => !known.has(address)).sort()
  groups
    .find(({ id }) => id === "other")!
    .sites.push(...unknown.map((address) => ({ name: null, addresses: [address] })))
  return groups
}

export function countMangaSites(groups: readonly MangaSiteGroup[]): number {
  return groups.reduce((count, { sites }) => count + sites.length, 0)
}

/** Without what a name is written with or without: capitals, full-width forms, spaces, hyphens. */
function fold(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s-]+/g, "")
}

/**
 * The sites whose name or address has `query` in it, or that the page at an address pasted from the
 * browser is on. The address found is each one's first.
 */
export function searchMangaSites(
  groups: readonly MangaSiteGroup[],
  query: string,
): readonly MangaSiteGroup[] {
  const text = fold(query)
  if (!text) return groups
  // Also a `www.` that no ending follows yet: no address here has one.
  const typed = toAddress(query.trim().toLowerCase()).replace(/^www\d?\./, "")
  const isPage = query.includes("/")
  const isFound = (address: string) =>
    urlMatchesPattern(`https://${typed}/`, `*.${address}`) ||
    // The rule for a mobile site alone translates no page of the desktop one, and none leads there.
    (fold(address).includes(fold(typed)) && !(isPage && MOBILE.test(address)))
  return groups
    .map(({ id, sites }) => ({
      id,
      sites: sites.flatMap((site) => {
        const found = site.addresses.filter(isFound)
        if (found.length === 0) return site.name && fold(site.name).includes(text) ? [site] : []
        const rest = site.addresses.filter((address) => !found.includes(address))
        return [{ ...site, addresses: [...found, ...rest] }]
      }),
    }))
    .filter(({ sites }) => sites.length > 0)
}
