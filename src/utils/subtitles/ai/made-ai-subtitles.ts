import type { AiSubtitles } from "./load-ai-subtitles"
import type { AiSubtitlesContext } from "./request-ai-subtitles"
import { resolveTranscriptVideo } from "@read-frog/definitions"
import { z } from "zod"
import { storage } from "#imports"
import { loadAiSubtitles } from "./load-ai-subtitles"

const MADE_KEY = "local:madeAiSubtitles"
const MAX_MADE = 500

const madeSchema = z.array(z.object({ video: z.string(), transcriptId: z.string() }))

async function readMade(): Promise<z.infer<typeof madeSchema>> {
  return madeSchema.safeParse(await storage.getItem(MADE_KEY)).data ?? []
}

/** The server's key for a video: its ids are only unique within a platform. */
function videoKey({
  url,
  mediaId,
}: Pick<AiSubtitlesContext, "url" | "mediaId">): string | undefined {
  const video = resolveTranscriptVideo({ url, mediaId })
  return video ? `${video.platform}:${video.videoId}` : undefined
}

/**
 * Keeps which transcription holds a video's AI subtitles, so they can be read
 * again after a reload. The server finds one by video only in `create`, which
 * starts a paid job when it finds none.
 *
 * Only for a transcription that is done: reading one that still waits can put
 * its job back in the server's queue.
 */
export async function rememberMadeAiSubtitles(
  context: Pick<AiSubtitlesContext, "url" | "mediaId">,
  transcriptId: string,
): Promise<void> {
  const video = videoKey(context)
  if (!video) return
  const others = (await readMade()).filter((made) => made.video !== video)
  await storage.setItem(MADE_KEY, [...others, { video, transcriptId }].slice(-MAX_MADE))
}

/** The AI subtitles this browser had for the video before, or null for none. Never makes any. */
export async function loadMadeAiSubtitles(
  context: Pick<AiSubtitlesContext, "url" | "mediaId" | "durationSec">,
): Promise<AiSubtitles | null> {
  const video = videoKey(context)
  const made = (await readMade()).find((entry) => entry.video === video)
  return made
    ? await loadAiSubtitles({
        transcriptId: made.transcriptId,
        durationSec: context.durationSec,
      })
    : null
}
