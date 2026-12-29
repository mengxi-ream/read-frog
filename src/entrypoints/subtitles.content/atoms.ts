import type { LanguageTag } from "@read-frog/definitions"
import type { ViewId } from "./ui/subtitles-settings-panel/views"
import type { SectionId } from "./ui/subtitles-sidebar/sections"
import type { SubtitlesSource } from "@/utils/constants/subtitles"
import type { CaptionDisplayLine } from "@/utils/live-captions/caption-display"
import type { AiSubtitlesWaitStart } from "@/utils/subtitles/fetchers"
import type { StateData, SubtitlesFragment, SubtitlesState } from "@/utils/subtitles/types"
import { atom, createStore } from "jotai"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { DEFAULT_SUBTITLE_POSITION, SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import { hasRenderableSubtitleByMode, isAwaitingTranslation } from "@/utils/subtitles/display-rules"
import { ROOT_VIEW } from "./ui/subtitles-settings-panel/views"
import { DEFAULT_SECTION_ID } from "./ui/subtitles-sidebar/sections"

export const subtitlesStore = createStore()

export const currentTimeMsAtom = atom<number>(0)

/** Keys the summary; null pauses it while navigation clears the previous source. */
export const currentVideoIdAtom = atom<string | null>(null)

/**
 * True while the host player is playing an ad (e.g. YouTube mid-roll).
 * Suppresses overlay content so main-video captions are not shown over ads.
 * Does not change user toggle intent (`subtitlesVisibleAtom`).
 */
export const adPlayingAtom = atom<boolean>(false)

/** True while the video has no media, as on a part switch; the overlay then shows nothing. */
export const videoLoadingAtom = atom<boolean>(false)

/** The AI transcription the reader is waiting on, which the loading message counts down; null when none is. */
export const aiSubtitlesWaitAtom = atom<AiSubtitlesWaitStart | null>(null)

/** Scheduler’s current *translated* cue only (null when no translated cue covers now). */
export const currentSubtitleAtom = atom<SubtitlesFragment | null>(null)

export const sourceLanguageAtom = atom<LanguageTag | null>(null)

/** Best original track (baseline or AI-segmented). Read-only for display/coordinator consumers. */
export const sourceTrackAtom = atom<SubtitlesFragment[]>([])

/** The scheduler's translated cues, for consumers that need the whole track
 * rather than whichever one covers now. */
export const translatedTrackAtom = atom<SubtitlesFragment[]>([])

/**
 * What a live capture of this tab hears now. It follows the audio as it plays, not the
 * video's clock, so it has no place on a track; its start and end are wall-clock times.
 */
export const liveCaptionAtom = atom<SubtitlesFragment | null>(null)

/**
 * The live caption as its own fixed-box overlay reads it: the last couple of sentences
 * with stable keys, so the box can slide and fade only what changed. Set together with
 * liveCaptionAtom; null when there is no live caption. Only the live-caption box reads it,
 * so normal video subtitles are untouched.
 */
export const liveCaptionDisplayAtom = atom<CaptionDisplayLine[] | null>(null)

/**
 * Display cue: a live caption first; else a translated scheduler cue; otherwise fall back
 * to the source track at the current time (used for original / pending bilingual UI).
 */
export const displaySubtitleAtom = atom((get): SubtitlesFragment | null => {
  const liveCaption = get(liveCaptionAtom)
  if (liveCaption) {
    return liveCaption
  }

  if (get(adPlayingAtom) || get(videoLoadingAtom)) {
    return null
  }

  const timeMs = get(currentTimeMsAtom)
  const scheduled = get(currentSubtitleAtom)
  // Only prefer the scheduler cue when it still covers now (guards time/atom desync).
  if (scheduled && scheduled.start <= timeMs && scheduled.end > timeMs) {
    return scheduled
  }

  return get(sourceTrackAtom).find((f) => f.start <= timeMs && f.end > timeMs) ?? null
})

export const subtitlesStateAtom = atom<StateData | null>(null)

export const subtitlesVisibleAtom = atom<boolean>(false)

export const subtitlesSourceAtom = atom<SubtitlesSource>(SUBTITLES_SOURCE.NATIVE)

export const subtitlesSettingsPanelOpenAtom = atom<boolean>(false)

export const subtitlesSettingsPanelViewAtom = atom<ViewId>(ROOT_VIEW)

/** The "no subtitles" prompt while it is on the player, so the scheduler can see it is in use. */
export const noSubtitlesPromptAtom = atom<HTMLElement | null>(null)

export const subtitlesTranslateButtonAtom = atom<HTMLElement | null>(null)

export const subtitlesSidebarOpenAtom = atom<boolean>(false)

export const videoSummaryPartialAtom = atom<string>("")

export const subtitlesSidebarActiveSectionAtom = atom<SectionId>(DEFAULT_SECTION_ID)

export const TranslatedDownloadPhase = {
  Idle: "idle",
  Checking: "checking",
  Preparing: "preparing",
  Translating: "translating",
  Complete: "complete",
} as const

// eslint-disable-next-line ts/no-redeclare
export type TranslatedDownloadPhase =
  (typeof TranslatedDownloadPhase)[keyof typeof TranslatedDownloadPhase]

export const translatedSubtitlesDownloadStatusAtom = atom<{
  phase: TranslatedDownloadPhase
  progress: number | null
}>({
  phase: TranslatedDownloadPhase.Idle,
  progress: null,
})

export interface SubtitlePosition {
  percent: number
  anchor: "top" | "bottom"
}

export const subtitlesPositionAtom = atom<SubtitlePosition>({ ...DEFAULT_SUBTITLE_POSITION })

export const subtitlesDisplayAtom = atom((get) => {
  const subtitle = get(displaySubtitleAtom)
  const stateData = get(subtitlesStateAtom)
  const isVisible = get(subtitlesVisibleAtom) || get(liveCaptionAtom) !== null
  const { style } = get(configFieldsAtomMap.videoSubtitles)

  // translationOnly must never fall back to source-only original for "content".
  const contentSubtitle =
    style.displayMode === "translationOnly"
      ? subtitle?.translation || subtitle?.tentativeTranslation
        ? subtitle
        : null
      : subtitle

  return {
    subtitle: contentSubtitle,
    stateData,
    isVisible,
  }
})

export const subtitlesShowStateAtom = atom((get): Exclude<SubtitlesState, "idle"> | undefined => {
  if (get(adPlayingAtom)) return undefined

  const { subtitle, stateData } = get(subtitlesDisplayAtom)
  const { style } = get(configFieldsAtomMap.videoSubtitles)
  const hasRenderable = hasRenderableSubtitleByMode(subtitle, style.displayMode)
  const isError = stateData?.state === "error"

  if (isError) return "error"

  return isAwaitingTranslation(subtitle, stateData) && !hasRenderable ? "loading" : undefined
})

export const subtitlesShowContentAtom = atom((get): boolean => {
  if (get(adPlayingAtom)) return false

  const { subtitle, stateData, isVisible } = get(subtitlesDisplayAtom)
  const { style } = get(configFieldsAtomMap.videoSubtitles)

  if (!isVisible) return false

  // An error shows alone: with lines still playing under it, stopped translation
  // would read as still going.
  if (stateData?.state === "error") return false

  return hasRenderableSubtitleByMode(subtitle, style.displayMode)
})
