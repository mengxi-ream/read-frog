import type { SubtitlesAiSegmentation } from "@/types/config/subtitles"
import type { CaptionLine } from "@/utils/subtitles/processor/caption-lines"
import type { SubtitlesFragment } from "@/utils/subtitles/types"
import { CaptionCutter, cutByRules } from "@/utils/subtitles/processor/caption-cutter"

interface SourceTrackOptions {
  videoId: string | null
  language: string
  subtitles: SubtitlesFragment[]
  isPreSegmented: boolean
  cut: SubtitlesAiSegmentation
}

/** The captions of a video as the site gives them, and the lines they are cut into. */
export class SourceTrack {
  readonly videoId: string | null
  subtitles: SubtitlesFragment[]
  /** Null for a track that is shown as it comes (`isPreSegmented`). */
  readonly cutter: CaptionCutter | null
  private readonly language: string

  constructor({ videoId, language, subtitles, isPreSegmented, cut }: SourceTrackOptions) {
    this.videoId = videoId
    this.language = language
    this.subtitles = subtitles
    this.cutter = isPreSegmented ? null : new CaptionCutter({ fragments: subtitles, language, cut })
  }

  /** The lines the video and the transcript show. */
  get lines(): CaptionLine[] {
    return this.cutter?.lines ?? this.subtitles
  }

  /** For a file, which would else have two cuts: one as far as the AI was asked, and our own. */
  get linesToSave(): CaptionLine[] {
    return this.cutter?.linesWithoutAi ?? this.subtitles
  }

  get linesByRules(): CaptionLine[] {
    return this.cutter ? cutByRules(this.subtitles, this.language) : this.subtitles
  }
}
