import type { MangaTabState } from "@/utils/manga/protocol"
import { atom } from "jotai"
import { writeConfigAtom } from "@/utils/atoms/config"
import { featureOnAtom } from "@/utils/atoms/features"
import { sitePatternForHost, urlMatchesPattern } from "@/utils/url-pattern"
import { popupHost } from "../host"

export const NO_MANGA_TAB: MangaTabState = {
  available: false,
  enabled: false,
  startsByItself: false,
  adapted: false,
}

/** Hydrated before the first render, so the tile it decides never changes under the pointer. */
export const mangaTabAtom = atom<MangaTabState>(NO_MANGA_TAB)

/** The tab as the popup opened, but for simple mode's switch, which is in the popup itself. */
export const isMangaPageAtom = atom(
  (get) => get(mangaTabAtom).available && get(featureOnAtom("manga")),
)

/**
 * Puts this site on the reader's list (`startsByItself`), or takes it off. Once on the list, manga
 * translation is turned on in the page the popup is over too, as by the tile: a site that comes on
 * the list starts nothing in the pages open by then.
 */
export const setMangaStartsByItselfAtom = atom(null, async (get, set, checked: boolean) => {
  const host = popupHost()
  const tab = await host.readTab()
  if (!tab?.url) return
  set(mangaTabAtom, (state) => ({ ...state, startsByItself: checked }))
  await set(writeConfigAtom, ({ manga }) => {
    const others = manga.autoTranslatePatterns.filter((item) => !urlMatchesPattern(tab.url, item))
    // The reader pointed at a page, not at a pattern: "here" is this host and anything under it.
    const site = sitePatternForHost(new URL(tab.url).hostname)
    return { manga: { ...manga, autoTranslatePatterns: checked ? [...others, site] : others } }
  })
  if (!checked || get(mangaTabAtom).enabled) return
  const { enabled } = await host.setMangaEnabled(tab.id, true)
  set(mangaTabAtom, (state) => ({ ...state, enabled }))
  // The page says what is missing, a login or pages, or asks which pictures are the pages. The
  // popup would be over it.
  if (!enabled) host.close({ returnFocus: false })
})
