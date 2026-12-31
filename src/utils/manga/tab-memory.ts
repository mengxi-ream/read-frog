import type { MangaTabChange, MangaTabMemory } from "./protocol"

/** What each tab remembers of manga translation: on stays on for the next chapter, in that tab. */
export const TAB_MEMORIES_KEY = "session:mangaTabMemories" as const

export const EMPTY_MANGA_TAB_MEMORY: MangaTabMemory = { on: null, ranOut: false, off: [] }

/** What a tab remembers once `change` has come of manga translation on one of its pages. */
export function changeMangaTabMemory(
  memory: MangaTabMemory,
  { kind, host, listedAs }: MangaTabChange,
): MangaTabMemory {
  const others = memory.off.filter((pattern) => !listedAs.includes(pattern))
  if (kind === "on") return { on: host, ranOut: false, off: others }
  if (kind === "off") return { ...memory, on: null, off: [...others, ...listedAs] }
  return { ...memory, on: null, ranOut: kind === "ranOut" }
}

/** Whether it was turned off in the tab for the page that is on the reader's list as `listedAs`. */
export function isOffInMangaTab({ off }: MangaTabMemory, listedAs: readonly string[]): boolean {
  return listedAs.some((pattern) => off.includes(pattern))
}
