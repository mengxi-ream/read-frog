import { storage } from "#imports"

// The sites none of our rules works on where the reader said the pages picked for them are right
// (side/manga/pick-pages.ts). Kept in this browser only: it is a list of the manga sites someone
// reads. The background writes it (background/manga/adapted-sites.ts).

export const ADAPTED_SITES_KEY = "local:mangaAdaptedSites" as const

/** What tells a site's kinds of pages apart in an address, where the rest names a work. */
const ROUTE_WORD =
  /^(?:baca|ch|chapters?|comics?|details?|episodes?|g|gallery|index|leer|ler|lire|list|manga|manhua|manhwa|page|product|read|reader|series|title|view|viewer|webtoons?|works?)$/i

function shapeOfPath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((part, index) =>
      ROUTE_WORD.test(part) || (index === 0 && !/\d/.test(part)) ? part.toLowerCase() : "*",
    )
    .join("/")
}

// The form of an address, the same for a site's other chapters and seldom for its other pages:
// that of https://site.example/read/some-title/12?page=3 is "site.example/read/*/*?page".
export function addressShape(url: string): string {
  const { host, pathname, search, hash } = new URL(url)
  // Not by its `searchParams`: Firefox doesn't let a content script go through them.
  const parameters = search.slice(1).split("&").filter(Boolean)
  const names = [...new Set(parameters.map((parameter) => parameter.split("=")[0]!))]
    .sort()
    .join("&")
  // Some readers are single-page apps that route by the hash.
  const route = /^#!?\//.test(hash) ? `#${shapeOfPath(hash.replace(/^#!?/, ""))}` : ""
  return `${host}/${shapeOfPath(pathname)}${names && `?${names}`}${route}`
}

export async function readAdaptedSites(): Promise<string[]> {
  const stored = await storage.getItem<unknown>(ADAPTED_SITES_KEY)
  return Array.isArray(stored) ? stored.filter((shape) => typeof shape === "string") : []
}
