import type { AnalyticsFailureReason } from "@/types/analytics"
import type { ErrorAction } from "@/utils/error-action"
import { i18n } from "@/utils/i18n"

export class SubtitlesError extends Error {
  readonly code: string
  readonly reason?: AnalyticsFailureReason

  constructor(code: string, reason?: AnalyticsFailureReason) {
    super(code)
    this.name = "SubtitlesError"
    this.code = code
    this.reason = reason
  }
}

export class ToastSubtitlesError extends SubtitlesError {
  readonly action?: ErrorAction

  constructor(code: string, action?: ErrorAction) {
    super(code)
    this.name = "ToastSubtitlesError"
    this.action = action
  }
}

export class OverlaySubtitlesError extends SubtitlesError {
  constructor(code: string, reason?: AnalyticsFailureReason) {
    super(code, reason)
    this.name = "OverlaySubtitlesError"
  }
}

/** The player's video could not be found, as when the page swaps it out while we look. */
export class VideoNotFoundError extends OverlaySubtitlesError {
  constructor() {
    super(i18n.t("subtitles.errors.videoNotFound"), "video_not_found")
  }
}

/** The video has no captions to load — a fact about the video, not a failure of ours. */
export class NoSubtitlesError extends OverlaySubtitlesError {
  constructor() {
    super(i18n.t("subtitles.errors.noSubtitlesFound"), "no_subtitles")
  }
}

/** The site has captions for the video, but their file or listing could not be read. */
export class TrackFileNotLoadedError extends OverlaySubtitlesError {
  constructor() {
    super(i18n.t("subtitles.errors.trackFileNotLoaded"), "track_load_failed")
  }
}

/** The player never answered with the video's caption tracks. */
export class SubtitlesTimeoutError extends OverlaySubtitlesError {
  constructor() {
    super(i18n.t("subtitles.errors.fetchSubTimeout"), "timeout")
  }
}
