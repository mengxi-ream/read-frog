import type { LanguageTag } from "@read-frog/definitions"
import type { ViewId } from "./ui/subtitles-settings-panel/views"
import type { SectionId } from "./ui/subtitles-sidebar/sections"
import type { SubtitlesSource } from "@/utils/constants/subtitles"
import type { AiSubtitlesWaitStart, LoadedAiSubtitles } from "@/utils/subtitles/fetchers"
import type { CaptionLine } from "@/utils/subtitles/processor/caption-lines"
import type { StateData, SubtitlesFragment, SubtitlesState } from "@/utils/subtitles/types"
import { getLanguageDirection } from "@read-frog/definitions"
import { atom, createStore } from "jotai"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { DEFAULT_SUBTITLE_POSITION, SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import { hasRenderableSubtitleByMode, isAwaitingTranslation } from "@/utils/subtitles/display-rules"
import { ROOT_VIEW } from "./ui/subtitles-settings-panel/views"
import { DEFAULT_SECTION_ID } from "./ui/subtitles-sidebar/sections"

export const subtitlesStore = createStore()

/** Keys the summary; null pauses it while navigation clears the previous source. */
export const currentVideoIdAtom = atom<string | null>(null)

/** Until it is known which video the page is on, if any: at first, and on the way to another one. */
export const isVideoPendingAtom = atom<boolean>(true)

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

/** The AI subtitles the player has, shown or not; null when it has none. */
export const aiSubtitlesLoadedAtom = atom<LoadedAiSubtitles | null>(null)

/** The line under way, with its translation once it has one (`SubtitlesScheduler`). */
export const currentSubtitleAtom = atom<SubtitlesFragment | null>(null)

export const sourceLanguageAtom = atom<LanguageTag | null>(null)

/** How the captions themselves run. A track whose language we can't tell goes by its first letter. */
export const sourceDirectionAtom = atom((get) => {
  const language = get(sourceLanguageAtom)
  return language ? getLanguageDirection(language) : "auto"
})

/** Every line of the captions, as the video shows them. */
export const sourceTrackAtom = atom<CaptionLine[]>([])

/** Those of `sourceTrackAtom` that have a translation, with it. */
export const translatedTrackAtom = atom<SubtitlesFragment[]>([])

/** The line to show: none while an ad plays or the video has no media. */
export const displaySubtitleAtom = atom((get): SubtitlesFragment | null =>
  get(adPlayingAtom) || get(videoLoadingAtom) ? null : get(currentSubtitleAtom),
)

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
  const isVisible = get(subtitlesVisibleAtom)
  const { style } = get(configFieldsAtomMap.videoSubtitles)

  // translationOnly must never fall back to source-only original for "content".
  const contentSubtitle =
    style.displayMode === "translationOnly" ? (subtitle?.translation ? subtitle : null) : subtitle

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
