import type { CaptionLine } from "@/utils/subtitles/processor/caption-lines"
import type { StateData, SubtitlesFragment, SubtitlesState } from "@/utils/subtitles/types"
import { isSameLine, lineKey } from "@/utils/subtitles/line-key"
import {
  adPlayingAtom,
  currentSubtitleAtom,
  noSubtitlesPromptAtom,
  sourceTrackAtom,
  subtitlesStateAtom,
  subtitlesStore,
  translatedTrackAtom,
  subtitlesVisibleAtom,
  videoLoadingAtom,
} from "./atoms"

const ERROR_STATE_AUTO_HIDE_MS = 5_000
/** Longer than a plain error: it has a button to reach. */
const NO_SUBTITLES_PROMPT_AUTO_HIDE_MS = 10_000
const NO_SUBTITLES_PROMPT_RECHECK_MS = 2_000

// A tap leaves `:hover` set until the next one, so a touched prompt is not hovered. A disabled
// button is a request still being checked.
const NO_SUBTITLES_PROMPT_IN_USE_SELECTOR =
  ":hover:not([data-touched]), :has(:focus-visible), :has(:disabled)"

function isNoSubtitlesPromptInUse(): boolean {
  return !!subtitlesStore.get(noSubtitlesPromptAtom)?.matches(NO_SUBTITLES_PROMPT_IN_USE_SELECTOR)
}

/** The provider's own translation outranks a machine one. */
function translationRank(fragment: SubtitlesFragment): number {
  if (fragment.translation === undefined) return 0
  if (fragment.placeholder === "machine") return 1
  return 2
}

/**
 * Holds the captions as the video and the transcript both show them: one track, so the two cannot
 * differ. One rule keeps a line from changing while it is read: while the time is inside the line
 * under way, it only takes in a translation it has none of. Once it is over, or the reader is
 * elsewhere, the video and the transcript go over to what has come meanwhile together.
 */
export class SubtitlesScheduler {
  private videoElement: HTMLVideoElement
  /** Starts with what the transcript loaded before there was a player. */
  private track: CaptionLine[] = subtitlesStore.get(sourceTrackAtom)
  /** The same captions cut anew, which take over once the line under way is over. */
  private nextTrack: CaptionLine[] | null = null
  /** By `lineKey`, so a translation outlives a new cut, and its own line's absence from one. */
  private translations = new Map<string, SubtitlesFragment>()
  /** The line under way, with the translation it shows. */
  private line: SubtitlesFragment | null = null
  private active = false
  private currentState: StateData = {
    state: "idle",
  }

  private errorAutoHideTimeoutId: ReturnType<typeof setTimeout> | null = null

  constructor({ videoElement }: { videoElement: HTMLVideoElement }) {
    this.videoElement = videoElement
    this.attachListeners()
  }

  start() {
    this.show()
  }

  /** The captions, or the same ones cut anew. `now`: the reader asked for it, so it does not wait. */
  setTrack(track: CaptionLine[], { now = false } = {}) {
    this.nextTrack = track
    if (now) this.line = null
    this.update()
  }

  /** The lines to translate: of the newest cut, and the one on screen where that one has it not. */
  getLinesToTranslate(): SubtitlesFragment[] {
    const newest = this.nextTrack ?? this.track
    const { line } = this
    return line && !newest.some((next) => isSameLine(next, line)) ? [line, ...newest] : newest
  }

  /** Takes translations in, each unless its line already has a better one (`translationRank`). */
  supplementSubtitles(translated: SubtitlesFragment[]) {
    for (const line of translated) {
      const known = this.translations.get(lineKey(line))
      if (!known || translationRank(line) >= translationRank(known)) {
        this.translations.set(lineKey(line), line)
      }
    }
    if (this.line && this.line.translation === undefined) this.line = this.translated(this.line)
    this.publish()
  }

  /** Translation holds: every machine translation goes, the one on screen included. */
  removeMachineTranslations() {
    for (const [key, line] of this.translations) {
      if (line.placeholder === "machine") this.translations.delete(key)
    }
    if (this.line?.placeholder === "machine") this.line = this.translated(this.line)
    this.publish()
  }

  private translated(line: SubtitlesFragment): SubtitlesFragment {
    const { translation, placeholder } = this.translations.get(lineKey(line)) ?? {}
    return { ...line, translation, placeholder }
  }

  getVideoElement(): HTMLVideoElement {
    return this.videoElement
  }

  getState(): SubtitlesState {
    return this.currentState.state ?? "idle"
  }

  isActive(): boolean {
    return this.active
  }

  stop() {
    this.active = false
    this.detachListeners()
    this.updateVisibility()
  }

  show() {
    this.active = true
    // Sync immediately: timeupdate may not fire while paused / mid-video.
    this.update()
    this.updateVisibility()
  }

  hide() {
    this.active = false
    this.updateVisibility()
  }

  /** Force a cue resolve from the live video clock (e.g. after an ad ends). */
  resyncFromVideo() {
    this.update()
  }

  setState(state: SubtitlesState, data?: Omit<StateData, "state">) {
    this.clearErrorAutoHide()
    this.currentState = { state, ...data }
    this.updateState()

    if (state === "error" && !data?.persistent) {
      this.scheduleErrorAutoHide(
        data?.offersAiSubtitles ? NO_SUBTITLES_PROMPT_AUTO_HIDE_MS : ERROR_STATE_AUTO_HIDE_MS,
      )
    }
  }

  private scheduleErrorAutoHide(delayMs: number) {
    this.errorAutoHideTimeoutId = setTimeout(() => {
      if (this.currentState.state !== "error") return
      if (this.currentState.offersAiSubtitles && isNoSubtitlesPromptInUse()) {
        this.scheduleErrorAutoHide(NO_SUBTITLES_PROMPT_RECHECK_MS)
        return
      }
      this.setState("idle")
    }, delayMs)
  }

  reset() {
    this.setState("idle")
    this.track = []
    this.nextTrack = null
    this.line = null
    this.translations.clear()
    subtitlesStore.set(sourceTrackAtom, this.track)
    this.publish()
  }

  private attachListeners() {
    this.videoElement.addEventListener("timeupdate", this.handleTimeUpdate)
    this.videoElement.addEventListener("seeking", this.handleSeeking)
    // The video empties as it swaps media, and has a picture again once the new media loads.
    this.videoElement.addEventListener("emptied", this.handleMediaChange)
    this.videoElement.addEventListener("loadeddata", this.handleMediaChange)
  }

  private detachListeners() {
    this.videoElement.removeEventListener("timeupdate", this.handleTimeUpdate)
    this.videoElement.removeEventListener("seeking", this.handleSeeking)
    this.videoElement.removeEventListener("emptied", this.handleMediaChange)
    this.videoElement.removeEventListener("loadeddata", this.handleMediaChange)
  }

  private handleTimeUpdate = () => {
    this.update()
  }

  private handleSeeking = () => {
    // The line under way is read again from elsewhere: it can show a better translation now.
    if (this.line) {
      this.line = this.translated(this.line)
      this.publish()
    }
    this.update()
  }

  private handleMediaChange = () => {
    this.update()
  }

  private update() {
    // HAVE_NOTHING: the video is between media, as on a part switch.
    subtitlesStore.set(videoLoadingAtom, this.videoElement.readyState === 0)
    // An ad plays through the same element, so its clock is not the video's: the line stays.
    const isAdPlaying = subtitlesStore.get(adPlayingAtom)
    const timeMs = Math.round(this.videoElement.currentTime * 1000)
    const covers = (line: SubtitlesFragment) => line.start <= timeMs && timeMs < line.end
    const { line, nextTrack } = this
    const isUnderWay = line !== null && (isAdPlaying || covers(line))
    // A cut that leaves the line under way as it is changes nothing that is being read.
    const takesOver =
      nextTrack !== null && (!isUnderWay || nextTrack.some((next) => isSameLine(next, line)))
    if (isUnderWay && !takesOver) return

    if (takesOver) {
      this.track = nextTrack
      this.nextTrack = null
      subtitlesStore.set(sourceTrackAtom, this.track)
    }
    if (!isUnderWay && !isAdPlaying) {
      const next = this.track.find(covers)
      this.line = next ? this.translated(next) : null
    }
    if (takesOver || this.line !== line) this.publish()
  }

  private publish() {
    const { line } = this
    subtitlesStore.set(currentSubtitleAtom, line)
    subtitlesStore.set(
      translatedTrackAtom,
      this.track.flatMap((row) => {
        // The row of the line under way says what the video does, its translation included.
        const shown = line && isSameLine(row, line) ? line : this.translated(row)
        return shown.translation === undefined ? [] : [shown]
      }),
    )
  }

  private updateState() {
    const stateData = this.currentState.state !== "idle" ? this.currentState : null
    subtitlesStore.set(subtitlesStateAtom, stateData)
  }

  private clearErrorAutoHide() {
    if (this.errorAutoHideTimeoutId !== null) {
      clearTimeout(this.errorAutoHideTimeoutId)
      this.errorAutoHideTimeoutId = null
    }
  }

  private updateVisibility() {
    subtitlesStore.set(subtitlesVisibleAtom, this.active)
  }
}
