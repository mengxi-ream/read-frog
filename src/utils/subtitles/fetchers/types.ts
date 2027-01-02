import type { SubtitlesFragment } from "@/utils/subtitles/types"

export interface SubtitlesFetcher {
  fetch: () => Promise<SubtitlesFragment[]>
  cleanup: () => void
  /**
   * Whether the track this fetcher loaded is still the one to take. With `held`, the lines an
   * earlier `fetch` gave, also whether `fetch` would give the same ones now: YouTube's follow the
   * AI segmentation switch, and the translated export can have had them parsed again since.
   */
  shouldUseSameTrack: (held?: SubtitlesFragment[]) => Promise<boolean>
  getSourceLanguage: () => string
  /**
   * The captions as the site has them, each with its line breaks: what the loaded track's languages
   * are told from. Without it they are told from what `fetch` gave, for Netflix and Prime Video with
   * the lines of a caption joined.
   */
  getCaptionTexts?: () => string[]
  hasAvailableSubtitles: () => Promise<boolean>
  hideNativeSubtitles?: () => void
  showNativeSubtitles?: () => void
  /**
   * Gives the player back its own captions where loading the subtitles changed
   * them: for a caller that reads the subtitles and shows nothing over the
   * player, as Chat's transcript reader does. YouTube's turns off what this
   * fetcher turned on. Netflix's puts back the viewer's own track, whichever
   * fetcher replaced it, as its page keeps one record a tab: with the
   * subtitles feature running, that can be the feature. The subtitles feature
   * hides the player's captions under its own while it runs
   * (`hideNativeSubtitles`), and does not call this.
   */
  restorePlayerCaptions?: () => Promise<void>
  /** The cues are shown as they come: no rule merges or cuts them. */
  isPreSegmented?: () => boolean
  /**
   * Pre-segmented cues that AI segmentation, when it is on, recuts all the same: cut to a width
   * rather than by a person, they can end in the middle of a sentence.
   */
  isRecutByAi?: () => boolean
}
