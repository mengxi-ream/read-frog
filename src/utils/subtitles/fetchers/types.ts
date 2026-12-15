import type { SubtitlesFragment } from "@/utils/subtitles/types"

export interface SubtitlesFetcher {
  fetch: () => Promise<SubtitlesFragment[]>
  cleanup: () => void
  shouldUseSameTrack: () => Promise<boolean>
  getSourceLanguage: () => string
  hasAvailableSubtitles: () => Promise<boolean>
  hideNativeSubtitles?: () => void
  showNativeSubtitles?: () => void
  /**
   * Gives the player back its own captions as this fetcher found them, where
   * loading the subtitles changed them: for a caller that reads the subtitles
   * and shows nothing over the player, as Chat's transcript reader does. The
   * subtitles feature hides the player's captions under its own while it runs
   * (`hideNativeSubtitles`), and does not call this.
   */
  restorePlayerCaptions?: () => Promise<void>
  isPreSegmented?: () => boolean
}
