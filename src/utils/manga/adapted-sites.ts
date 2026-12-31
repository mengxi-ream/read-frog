import { storage } from "#imports"

// The sites none of our rules works on where the reader said the pages picked for them are right
// (side/manga/pick-pages.ts). Kept in this browser only: it is a list of the manga sites someone
// reads. The background writes it (background/manga/adapted-sites.ts).

export const ADAPTED_SITES_KEY = "local:mangaAdaptedSites" as const

/** What tells a site's kinds of pages apart in an address, where the rest names a work. */
const ROUTE_WORD =
  /^(?:baca|ch|chapters?|comics?|details?|episodes?|g|gallery|index|leer|ler|lire|list|manga|manhua|manhwa|page|product|read|reader|series|title|view|viewer|webtoons?|works?)$/i
/** Parameters that a chapter's address may have or not: the page it is at, and where a link was. */
const PASSING_PARAMETER = /^(?:p|pg|page|utm_\w+|\w*clid)$/i
/** The page that a reader adds to its chapter's address as it is turned. */
const PAGE_PART = /\/(?:(?:p|page)\/)?\d+(?:\.html?)?\/?$/i

function shapeOfPath(path: string): string {
  const parts = path.split("/").filter(Boolean)
  return parts.map((part) => (ROUTE_WORD.test(part) ? part.toLowerCase() : "*")).join("/")
}

// The forms of an address, the same for a site's other chapters and seldom for its other pages:
// that of https://site.example/read/some-title/12?id=3 is "site.example/read/*/*?id". The first is
// its own; where it may be a later page of a chapter, the second is that chapter's.
export function addressShapes(url: string): string[] {
  const { host, pathname, search, hash } = new URL(url)
  // Not by its `searchParams`: Firefox doesn't let a content script go through them.
  const parameters = search.slice(1).split("&").filter(Boolean)
  const names = [...new Set(parameters.map((parameter) => parameter.split("=")[0]!))]
    .filter((name) => !PASSING_PARAMETER.test(name))
    .sort()
    .join("&")
  // Some readers are single-page apps that route by the hash.
  const route = /^#!?\//.test(hash) ? hash.replace(/^#!?/, "") : ""
  const shapeOf = (path: string, routed: string) =>
    `${host}/${shapeOfPath(path)}${names && `?${names}`}${routed && `#${shapeOfPath(routed)}`}`
  const own = shapeOf(pathname, route)
  return [...new Set([own, shapeOf(pathname.replace(PAGE_PART, ""), route.replace(PAGE_PART, ""))])]
}

/** A page's number after a chapter's, as in "/read/some-title/12/2". */
const PAGE_OF_CHAPTER = /(?:\d[^/]*|\/(?:p|page))\/\d+(?:\.html?)?\/?$/i
/** The shape of a chapter that is told from its title's own page. */
const TITLE_AND_CHAPTER = /\*\/\*(?:\?|$)/

/**
 * What to keep of an address whose pages the reader confirmed: its own shape, and at a later page
 * of a chapter also the chapter's, or its first page would be asked about again. Not where the
 * number looks like the chapter: "/comic/5/12" would have the title's page "/comic/5" kept. The
 * address doesn't always tell: of "/manga/official/984000706/11009" the title's page is kept.
 */
export function shapesToKeep(url: string): string[] {
  const { pathname, hash } = new URL(url)
  const [own, chapter] = addressShapes(url)
  const isLaterPage = PAGE_OF_CHAPTER.test(pathname) || PAGE_OF_CHAPTER.test(hash)
  return chapter && isLaterPage && TITLE_AND_CHAPTER.test(chapter) ? [own!, chapter] : [own!]
}

/** Whether two shapes are of one site. */
export function areOfOneSite(one: string, other: string): boolean {
  return one.split("/", 1)[0] === other.split("/", 1)[0]
}

export async function readAdaptedSites(): Promise<string[]> {
  const stored = await storage.getItem<unknown>(ADAPTED_SITES_KEY)
  return Array.isArray(stored) ? stored.filter((shape) => typeof shape === "string") : []
}
