import type { ControlsConfig, PhonePlayerConfig } from "@/entrypoints/subtitles.content/platforms"
import type { Config } from "@/types/config/config"
import type { SubtitlesPlatform } from "@/types/config/subtitles"

export interface SubtitlesProvidersAdapter {
  /** Which site's player this is; the settings panel's auto-start switch sets this site's mode. */
  readonly platform: SubtitlesPlatform
  readonly embedded: boolean | undefined
  readonly containerShrinkRatio: ((container: HTMLElement) => number | null) | undefined
  readonly phonePlayer: PhonePlayerConfig | undefined
  readonly supportsAiSubtitles: boolean
  getControlsConfig: () => ControlsConfig | undefined
  readonly supportsSidebar: boolean
  generateVideoSummary: (config: Config, videoId?: string | null) => Promise<string | null>
  hasSubtitlesAvailable: () => Promise<boolean>
  ensureSourceTrackPublished: () => Promise<void>
  seekTo: (seconds: number) => void
  getVideoElement: () => HTMLVideoElement | null
  /** The platform's link to the playing video, when the page URL does not name it. */
  getVideoPageUrl: () => string | null
  toggleSubtitlesManually: (enabled: boolean) => void
  toggleSubtitlesByShortcut: (enabled: boolean) => void
  requestAiSubtitles: () => Promise<void>
  /** Whether the AI request would turn the playing video away as live, by the platform's own check. */
  isLiveContent: () => Promise<boolean>
  /**
   * Whether the playing video is private, by the platform's own check. The AI request checks live
   * first, so a private live stream is turned away as live, not as private.
   */
  isPrivateVideo: () => Promise<boolean>
  /** Whether a playing video without subtitles may be offered AI ones, by the platform's own check. */
  canOfferAiSubtitles: () => Promise<boolean>
  downloadSourceSubtitles: () => Promise<void>
  downloadTranslatedSubtitles: () => Promise<void>
}
