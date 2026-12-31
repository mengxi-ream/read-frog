import type { MangaTabState } from "@/utils/manga/protocol"
import { atom } from "jotai"

export const NO_MANGA_TAB: MangaTabState = {
  available: false,
  enabled: false,
  adapted: false,
}

/** Hydrated before the first render, so the tile it decides never changes under the pointer. */
export const mangaTabAtom = atom<MangaTabState>(NO_MANGA_TAB)
