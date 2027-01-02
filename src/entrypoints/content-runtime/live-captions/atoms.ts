import type { CaptionDisplayLine } from "@/utils/live-captions/caption-display"
import type { CaptionWord } from "@/utils/live-captions/caption-words"
import type { LiveCaptionsNoticeAction } from "@/utils/live-captions/notice-action"
import type { LiveCaptionsLanguage, LiveCaptionsMicrophone } from "@/utils/live-captions/protocol"
import { atom } from "jotai"

/** `listening` only until the first words come: after that the words say it. */
export type LiveCaptionStatus = "connecting" | "listening" | "reconnecting"

/** Why captions stopped or did not start, in the place where they would be. */
export interface LiveCaptionEnd {
  message: string
  action: LiveCaptionsNoticeAction | null
  dismiss: () => void
}

/**
 * What a live capture of this tab hears now, and the one layer that shows it: the video
 * subtitles layer of the page's player, or a layer of its own over the page.
 */
export interface LiveCaption {
  /** Empty while nothing is said. */
  lines: CaptionDisplayLine[]
  /** In place of `lines` where the server translates: text that only grows, word by word. */
  words?: { original: CaptionWord[]; translation: CaptionWord[] }
  layer: "player" | "page"
  status?: LiveCaptionStatus
  /** Takes the translation's row while translations keep failing. */
  notice?: string
  /** With it, nothing runs any more. */
  end?: LiveCaptionEnd
  /** The language last heard. */
  language?: LiveCaptionsLanguage
  /** Left out where only the tab is captioned. */
  microphone?: LiveCaptionsMicrophone
}

/** Null when captions are off. Lives in `subtitlesStore`, which the player's layer reads. */
export const liveCaptionAtom = atom<LiveCaption | null>(null)
