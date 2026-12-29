import type { CaptionDisplayLine } from "@/utils/live-captions/caption-display"
import { atom } from "jotai"

/**
 * What a live capture of this tab hears now, and the one layer that shows it: the video
 * subtitles layer of the page's player, or a layer of its own over the page.
 */
export interface LiveCaption {
  lines: CaptionDisplayLine[]
  layer: "player" | "page"
  /** Takes the translation's row while translations keep failing. */
  notice?: string
}

/** Null when there is nothing to show. Lives in `subtitlesStore`, which the player's layer reads. */
export const liveCaptionAtom = atom<LiveCaption | null>(null)
