import type { ErrorAction } from "@/utils/error-action"
import { i18n } from "@/utils/i18n"

/** What went wrong, apart from the translated message. Analytics maps it to a failure reason. */
export type SubtitlesErrorCode =
  | "SUBTITLES_NOT_FOUND"
  | "SUBTITLES_VIDEO_NOT_FOUND"
  | "SUBTITLES_TIMEOUT"
  | "SUBTITLES_TRACK_LOAD_FAILED"
  | "SUBTITLES_NETWORK"

export class SubtitlesError extends Error {
  readonly code?: SubtitlesErrorCode

  constructor(message: string, code?: SubtitlesErrorCode) {
    super(message)
    this.name = "SubtitlesError"
    this.code = code
  }
}

export class ToastSubtitlesError extends SubtitlesError {
  readonly action?: ErrorAction

  constructor(message: string, action?: ErrorAction) {
    super(message)
    this.name = "ToastSubtitlesError"
    this.action = action
  }
}

export class OverlaySubtitlesError extends SubtitlesError {
  constructor(message: string, code?: SubtitlesErrorCode) {
    super(message, code)
    this.name = "OverlaySubtitlesError"
  }
}

/** The player's video could not be found, as when the page swaps it out while we look. */
export class VideoNotFoundError extends OverlaySubtitlesError {
  constructor() {
    super(i18n.t("subtitles.errors.videoNotFound"), "SUBTITLES_VIDEO_NOT_FOUND")
  }
}

/** The video has no captions to load — a fact about the video, not a failure of ours. */
export class NoSubtitlesError extends OverlaySubtitlesError {
  constructor() {
    super(i18n.t("subtitles.errors.noSubtitlesFound"), "SUBTITLES_NOT_FOUND")
  }
}

/** The site has captions for the video, but their file or listing could not be read. */
export class TrackFileNotLoadedError extends OverlaySubtitlesError {
  constructor(message = i18n.t("subtitles.errors.trackFileNotLoaded")) {
    super(message, "SUBTITLES_TRACK_LOAD_FAILED")
  }
}

/** The player never answered with the video's caption tracks. */
export class SubtitlesTimeoutError extends OverlaySubtitlesError {
  constructor() {
    super(i18n.t("subtitles.errors.fetchSubTimeout"), "SUBTITLES_TIMEOUT")
  }
}
