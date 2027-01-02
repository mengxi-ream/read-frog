import type { UseQueryResult } from "@tanstack/react-query"
import type { TranscriptLine } from "@/utils/subtitles/transcript"
import { useQuery } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { useMemo } from "react"
import { isSameLine } from "@/utils/subtitles/line-key"
import { buildTranscript } from "@/utils/subtitles/transcript"
import {
  currentVideoIdAtom,
  displaySubtitleAtom,
  isVideoPendingAtom,
  sourceTrackAtom,
  translatedTrackAtom,
} from "../../../../atoms"
import { useSubtitlesUI } from "../../../subtitles-ui-context"

interface TranscriptLines {
  lines: TranscriptLine[]
  activeIndex: number
  videoId: string | null
  /** False on a page without one, such as YouTube's home page, where the query never runs. */
  hasVideo: boolean
  query: UseQueryResult<boolean>
}

export function useTranscriptLines(): TranscriptLines {
  const { ensureSourceTrackPublished } = useSubtitlesUI()
  const source = useAtomValue(sourceTrackAtom)
  const translated = useAtomValue(translatedTrackAtom)
  const videoId = useAtomValue(currentVideoIdAtom)
  const hasVideo = useAtomValue(isVideoPendingAtom) || videoId !== null

  const lines = useMemo(() => buildTranscript(source, translated), [source, translated])
  // The line the video shows, never one worked out from the time: the two could then differ.
  const shown = useAtomValue(displaySubtitleAtom)
  const activeIndex = useMemo(
    () => (shown ? lines.findIndex((line) => isSameLine(line, shown)) : -1),
    [lines, shown],
  )

  const query = useQuery({
    queryKey: ["subtitles", "source-track", videoId],
    queryFn: async () => {
      await ensureSourceTrackPublished()
      return true
    },
    // Between two videos there is none, and the source is still the last one's: with AI subtitles,
    // asking it would have the next video transcribed.
    enabled: lines.length === 0 && videoId !== null,
    retry: false,
    meta: { suppressToast: true },
  })

  return { lines, activeIndex, videoId, hasVideo, query }
}
