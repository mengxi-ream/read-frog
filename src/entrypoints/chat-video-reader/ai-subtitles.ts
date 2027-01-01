import type { PlatformConfig } from "@/entrypoints/subtitles.content/platforms"
import type { AiSubtitlesState } from "@/utils/chat/read-transcript"
import type { PageAiSubtitles } from "@/utils/subtitles/ai/page-ai-subtitles"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { canMakeAiSubtitles } from "@/entrypoints/subtitles.content/platforms/can-make-ai-subtitles"
import { createLogger } from "@/utils/logging/logger"
import { loadMadeAiSubtitles } from "@/utils/subtitles/ai/made-ai-subtitles"
import { getPageAiSubtitles } from "@/utils/subtitles/ai/page-ai-subtitles"

const log = createLogger("chat-video-reader")

export type AiSubtitlesRead =
  | { status: "read"; language: string; lines: SubtitlesFragment[] }
  | { status: "none"; state: AiSubtitlesState }

function readLoaded(page: PageAiSubtitles | null, videoId: string) {
  // The player can still hold the last video's for a moment after the page went on.
  if (page?.loaded?.videoId !== videoId || page.loaded.lines.length === 0) return null
  const { language, lines } = page.loaded
  return { status: "read", language, lines } as const
}

/** The AI subtitles the player shows now, or null when it shows none. */
export async function readShownAiSubtitles(config: PlatformConfig) {
  if (!getPageAiSubtitles()?.showing) return null
  const video = await config.createAiSubtitlesContext?.()
  return video ? readLoaded(getPageAiSubtitles(), video.videoId) : null
}

/**
 * The AI subtitles of the video the player is on, shown or not: those in the
 * player, or those this browser had for it before. Only reads. AI subtitles
 * use up the user's minutes, so only the user's own click makes them.
 */
export async function readAiSubtitles(config: PlatformConfig): Promise<AiSubtitlesRead> {
  const video = await config.createAiSubtitlesContext?.()
  const page = getPageAiSubtitles()
  if (video) {
    const loaded = readLoaded(page, video.videoId)
    if (loaded) return loaded
    if (page?.makingFor === video.videoId) return { status: "none", state: "making" }
    const made = await loadMadeAiSubtitles(video).catch((error: unknown) => {
      // As when the user has signed out since, or their plan has ended.
      log.warn("Could not load the AI subtitles made before", { error })
      return null
    })
    if (made) {
      return made.segments.length > 0
        ? { status: "read", language: made.detectedLanguage, lines: made.segments }
        : { status: "none", state: "no-speech" }
    }
  }
  if (!config.createAiSubtitlesContext || !(await canMakeAiSubtitles(config))) {
    return { status: "none", state: "unavailable" }
  }
  return { status: "none", state: page ? "in-player" : "no-player-button" }
}
