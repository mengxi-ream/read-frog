import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { orpcClient } from "@/utils/orpc/client"

const MS_PER_SECOND = 1_000

export interface AiSubtitles {
  segments: SubtitlesFragment[]
  /** "" when the transcription names none. */
  detectedLanguage: string
}

/** Reads a transcription that is done. On the server this only reads: it never starts a job. */
export async function loadAiSubtitles({
  transcriptId,
  durationSec,
}: {
  transcriptId: string
  durationSec: number
}): Promise<AiSubtitles> {
  const { segments, detectedLanguage } = await orpcClient.videoTranscript.getSubtitles({
    id: transcriptId,
    durationSec,
  })
  return {
    segments: segments.map((segment: { start: number; end: number; text: string }) => ({
      text: segment.text,
      start: Math.round(segment.start * MS_PER_SECOND),
      end: Math.round(segment.end * MS_PER_SECOND),
    })),
    detectedLanguage: detectedLanguage ?? "",
  }
}
