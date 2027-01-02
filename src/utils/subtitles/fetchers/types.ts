import type { SubtitlesFragment } from "@/utils/subtitles/types"

export interface SubtitlesFetcher {
  fetch: () => Promise<SubtitlesFragment[]>
  cleanup: () => void
  /**
   * Whether the player is still on the track this fetcher loaded. With `held`, the lines an earlier
   * `fetch` gave, YouTube's also tells whether that is their track: the translated download can have
   * loaded another since.
   */
  shouldUseSameTrack: (held?: SubtitlesFragment[]) => Promise<boolean>
  getSourceLanguage: () => string
  hasAvailableSubtitles: () => Promise<boolean>
  hideNativeSubtitles?: () => void
  showNativeSubtitles?: () => void
  /**
   * Gives the player back its own captions where loading the subtitles changed
   * them: for a caller that reads the subtitles and shows nothing over the
   * player, as Chat's transcript reader does. YouTube's turns off what this
   * fetcher turned on. Netflix's page keeps one record a tab, so it puts back
   * the track the latest load switched away from, whichever fetcher loaded:
   * with the subtitles feature running, that can be the feature's switch, and
   * the player goes back to the track the user had. The subtitles feature
   * hides the player's captions under its own while it runs
   * (`hideNativeSubtitles`), and does not call this.
   */
  restorePlayerCaptions?: () => Promise<void>
  /** The cues are shown as they come: no rule merges or cuts them. */
  isPreSegmented?: () => boolean
}
