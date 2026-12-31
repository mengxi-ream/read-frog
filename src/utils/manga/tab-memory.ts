import type { MangaTabChange, MangaTabMemory } from "./protocol"
import { siteOf } from "./site-of"

export const EMPTY_MANGA_TAB_MEMORY: MangaTabMemory = { on: null, ranOut: false, off: [] }

/** What a tab remembers once `change` has come of manga translation on a page of `host`. */
export function changeMangaTabMemory(
  memory: MangaTabMemory,
  host: string,
  change: MangaTabChange,
): MangaTabMemory {
  const site = siteOf(host)
  const others = memory.off.filter((other) => other !== site)
  if (change === "on") return { on: host, ranOut: false, off: others }
  if (change === "off") return { ...memory, on: null, off: [...others, site] }
  return { ...memory, on: null, ranOut: change === "ranOut" }
}

/** Whether it was turned off in the tab on the site `host` is of. */
export function isOffInMangaTab({ off }: MangaTabMemory, host: string): boolean {
  return off.includes(siteOf(host))
}
