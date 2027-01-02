import type { NativeSubtitlesSource } from "@/entrypoints/subtitles.content/platforms/native-fetchers"
import type {
  AiSubtitlesState,
  VideoInfo,
  VideoPosition,
  VideoRead,
  VideoTranscript,
} from "@/utils/chat/read-transcript"
import type { SubtitlesFetcher } from "@/utils/subtitles/fetchers/types"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { NATIVE_SUBTITLES_SOURCES } from "@/entrypoints/subtitles.content/platforms/native-fetchers"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { createLogger } from "@/utils/logging/logger"
import { pollUntil } from "@/utils/poll"
import { NoSubtitlesError, VideoNotFoundError } from "@/utils/subtitles/errors"
import { getSubtitlesPlatformForHostname } from "@/utils/subtitles/platform-host"
import { optimizeSubtitles } from "@/utils/subtitles/processor/optimizer"
import { readAiSubtitles, readShownAiSubtitles } from "./ai-subtitles"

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
 * the fetcher's rules pick with nothing remembered and no language wanted. The
 * subtitles feature can show another: one the viewer picked on Bilibili or X,
 * or the one in their target language, if they prefer that. Merged into
 * sentences as the feature's transcript and its downloads are
 * (`SourceSubtitlesCache`). Empty for a video with none.
 */
async function loadSourceLines(fetcher: SubtitlesFetcher): Promise<SubtitlesFragment[]> {
  if (!(await fetcher.hasAvailableSubtitles())) return []
  const fragments = await fetcher.fetch()
  return fetcher.isPreSegmented?.()
    ? fragments
    : optimizeSubtitles(fragments, fetcher.getSourceLanguage())
}

function positionOf(video: HTMLVideoElement | null): VideoPosition | null {
  if (!video) return null
  return { at: Math.round(video.currentTime * 1000), playing: !video.paused && !video.ended }
}

type CaptionsRead =
  | { status: "read"; language: string; lines: SubtitlesFragment[] }
  | { status: "no-video" }
  | { status: "no-captions" }
  | { status: "failed"; message: string }

/**
 * Reads the captions of the video this frame plays, with the platform's own
 * fetcher: the one the subtitles feature builds. Never a translation.
 *
 * Gives the player back its captions: what loading turned on to be given them
 * goes back off, and the subtitles feature, if it runs here, is not told
 * anything. On Netflix that puts back the viewer's own track, also where the
 * feature had replaced it (see `restorePlayerCaptions`).
 */
async function readCaptions(source: NativeSubtitlesSource): Promise<CaptionsRead> {
  const fetcher = source.createFetcher()
  try {
    const lines = await loadSourceLines(fetcher)
    if (lines.length === 0) return { status: "no-captions" }
    return { status: "read", language: fetcher.getSourceLanguage(), lines }
  } catch (error) {
    if (error instanceof NoSubtitlesError) return { status: "no-captions" }
    if (error instanceof VideoNotFoundError) return { status: "no-video" }
    log.warn("Could not read the video's captions", { error })
    return { status: "failed", message: error instanceof Error ? error.message : String(error) }
  } finally {
    await fetcher.restorePlayerCaptions?.().catch((error: unknown) => {
      log.warn("Could not give the player its captions back", { error })
    })
    // Lets go of the rest, as a text track the fetcher switched on to load its cues.
    fetcher.cleanup()
  }
}

type TranscriptFound =
  | {
      status: "read"
      source: VideoTranscript["source"]
      language: string
      lines: SubtitlesFragment[]
    }
  | { status: "no-video" }
  | { status: "no-captions"; aiSubtitles: AiSubtitlesState }
  | { status: "not-ready" | "failed"; message: string }

/**
 * The AI subtitles the player shows come first: they are what the user is
 * watching by, and they asked for them, even where the video has captions.
 * Then come the video's captions, and where none can be read, AI subtitles
 * that are there but not shown.
 */
async function findTranscript(source: NativeSubtitlesSource): Promise<TranscriptFound> {
  const config = source.getConfig()
  const shown = config && (await readShownAiSubtitles(config))
  if (shown) return { ...shown, source: "ai" }

  const captions = await readCaptions(source)
  if (captions.status === "read") return { ...captions, source: "captions" }
  if (captions.status === "no-video") return captions

  const ai = config && (await readAiSubtitles(config))
  if (ai?.status === "read") return { ...ai, source: "ai" }
  if (captions.status === "failed") return captions
  const aiSubtitles = ai?.state ?? "unavailable"
  if (aiSubtitles === "unavailable" && (await config?.subtitlesNeedLogin?.())) {
    return {
      status: "not-ready",
      message:
        "The video has captions, but the site gives them only to viewers who are signed in, and the user is not signed in there. Say so, and ask the user to sign in to the site, reload the page and ask again.",
    }
  }
  return { status: "no-captions", aiSubtitles }
}

/**
 * Reads what is said in the video this frame plays, from its captions or from
 * the AI subtitles the user had made for it. It never makes any: see
 * `readAiSubtitles`. With it comes where the player is in the video, for a
 * question about what was just said.
 *
 * Runs whether or not the subtitles feature is on: reading a video is Chat's,
 * as reading the page is.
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

  // Taken before anything loads, which can take seconds: the question was about where the
  // user was when they asked it.
  const position = positionOf(source.getVideo())
  const found = await findTranscript(source)
  if (source.getVideoId() !== videoId) {
    return {
      status: "failed",
      video,
      message: "The page went on to another video while its captions were being read.",
    }
  }
  if (found.status === "no-video") return found
  if (found.status !== "read") return { ...found, video }
  return {
    status: "read",
    transcript: {
      ...video,
      source: found.source,
      language: found.language,
      // Only what is said and when: a fragment can carry a translation.
      lines: found.lines.map(({ start, end, text }) => ({ start, end, text })),
      position,
    },
  }
}
