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
// its own, which is kept; where it may be a later page of a chapter, the second is that chapter's.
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

/** Whether two shapes are of one site. */
export function areOfOneSite(one: string, other: string): boolean {
  return one.split("/", 1)[0] === other.split("/", 1)[0]
}

export async function readAdaptedSites(): Promise<string[]> {
  const stored = await storage.getItem<unknown>(ADAPTED_SITES_KEY)
  return Array.isArray(stored) ? stored.filter((shape) => typeof shape === "string") : []
}
