import type {
  TranscriptLine,
  VideoInfo,
  VideoPosition,
  VideoRead,
} from "@/utils/chat/read-transcript"
import type { SubtitlesFetcher } from "@/utils/subtitles/fetchers/types"
import { NATIVE_SUBTITLES_SOURCES } from "@/entrypoints/subtitles.content/platforms/native-fetchers"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { createLogger } from "@/utils/logging/logger"
import { pollUntil } from "@/utils/poll"
import { NoSubtitlesError, VideoNotFoundError } from "@/utils/subtitles/errors"
import { getSubtitlesPlatformForHostname } from "@/utils/subtitles/platform-host"
import { optimizeSubtitles } from "@/utils/subtitles/processor/optimizer"

const log = createLogger("chat-video-reader")

/**
 * The longest an ad before or inside the video is waited out. During one, the
 * player is on the ad: its captions are the ad's, and so is what it would hand
 * over to load the video's. A bumper is over well within it, and a skippable
 * ad only if the viewer skips it, which the reader never does. Past it, or
 * through ads one after another, the answer is that the video is not ready.
 */
export const AD_WAIT_MS = 40_000
const AD_POLL_INTERVAL_MS = 500

/**
 * The video's own captions as lines, in the language they are in: the track
 * the fetcher's rules pick with nothing remembered, which on Bilibili and X
 * can be another than the one the subtitles feature shows after the viewer
 * picked one. Merged into sentences as the feature's transcript and its
 * downloads are (`SourceSubtitlesCache`). Empty for a video with none.
 */
async function loadSourceLines(fetcher: SubtitlesFetcher): Promise<TranscriptLine[]> {
  if (!(await fetcher.hasAvailableSubtitles())) return []
  const fragments = await fetcher.fetch()
  const lines = fetcher.isPreSegmented?.()
    ? fragments
    : optimizeSubtitles(fragments, fetcher.getSourceLanguage())
  // Only what is said and when: a fragment can carry a translation.
  return lines.map(({ start, end, text }) => ({ start, end, text }))
}

function positionOf(video: HTMLVideoElement | null): VideoPosition | null {
  if (!video) return null
  return { at: Math.round(video.currentTime * 1000), playing: !video.paused && !video.ended }
}

/**
 * Reads the captions of the video this frame plays, with the platform's own
 * fetcher: the one the subtitles feature builds. Never an AI transcription,
 * which costs the user money, and never a translation. With them, where the
 * player is in the video, for a question about what was just said.
 *
 * Gives the player back its captions: what loading turned on to be given them
 * goes back off, and the subtitles feature, if it runs here, is not told
 * anything. On Netflix that puts back the track the latest load in the tab
 * switched away from, the feature's own included (see `restorePlayerCaptions`).
 * Runs whether or not that feature is on: reading a video is Chat's, as
 * reading the page is.
 */
export async function readVideo(): Promise<VideoRead> {
  const platform = getSubtitlesPlatformForHostname(window.location.hostname)
  if (!platform) return { status: "no-video" }

  const source = NATIVE_SUBTITLES_SOURCES[platform]
  source.selectPlayer?.()
  const videoId = source.getVideoId()
  if (!videoId) return { status: "no-video" }

  const video: VideoInfo = {
    title: getSourceDocumentTitle(),
    url: source.getVideoPageUrl?.() ?? window.location.href,
  }
  if (source.isUnstarted?.()) {
    return {
      status: "not-ready",
      video,
      message:
        "The video has not been started, and its captions load only once it plays. Say so, and ask the user to start it and then ask again.",
    }
  }
  const { isAdPlaying } = source
  if (isAdPlaying?.()) {
    const over = await pollUntil(() => (isAdPlaying() ? null : true), {
      timeoutMs: AD_WAIT_MS,
      intervalMs: AD_POLL_INTERVAL_MS,
    })
    if (!over) {
      return {
        status: "not-ready",
        video,
        message:
          "An ad is playing in place of the video, and its captions can be read once the ad is over. Say so, and ask the user to ask again then.",
      }
    }
  }

  // Taken before the captions load, which can take seconds: the question was about where the
  // user was when they asked it.
  const position = positionOf(source.getVideo())
  const fetcher = source.createFetcher()
  try {
    const lines = await loadSourceLines(fetcher)
    if (source.getVideoId() !== videoId) {
      return {
        status: "failed",
        video,
        message: "The page went on to another video while its captions were being read.",
      }
    }
    if (lines.length === 0) return { status: "no-captions", video }
    return {
      status: "read",
      transcript: { ...video, language: fetcher.getSourceLanguage(), lines, position },
    }
  } catch (error) {
    if (error instanceof NoSubtitlesError) return { status: "no-captions", video }
    if (error instanceof VideoNotFoundError) return { status: "no-video" }
    log.warn("Could not read the video's captions", { error })
    return {
      status: "failed",
      video,
      message: error instanceof Error ? error.message : String(error),
    }
  } finally {
    await fetcher.restorePlayerCaptions?.().catch((error: unknown) => {
      log.warn("Could not give the player its captions back", { error })
    })
    // Lets go of the rest, as a text track the fetcher switched on to load its cues.
    fetcher.cleanup()
  }
}
