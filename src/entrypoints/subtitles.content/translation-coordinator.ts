import type { Config } from "@/types/config/config"
import type { BatchQueueConfig } from "@/types/config/translate"
import type { CaptionCutter } from "@/utils/subtitles/processor/caption-cutter"
import type { SubtitlesVideoContext } from "@/utils/subtitles/processor/translator"
import type { StateData, SubtitlesFragment, SubtitlesState } from "@/utils/subtitles/types"
import { dequal } from "dequal"
import { storage } from "#imports"
import { parseConfig } from "@/utils/config/repair"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import {
  FAILED_BATCH_RETRY_MS,
  MACHINE_PLACEHOLDER_LEAD_MS,
  PLAY_RETRY_SETTLE_MS,
  SEGMENT_LOOK_AHEAD_MS,
  SEEK_SETTLE_MS,
  TRANSLATE_LOOK_AHEAD_MS,
} from "@/utils/constants/subtitles"
import { DEFAULT_BATCH_CONFIG } from "@/utils/constants/translate"
import { getBuiltInAiRefusalKind } from "@/utils/hosted-ai/refusal"
import { getBuiltInAiRequestId } from "@/utils/hosted-ai/request-id"
import { createLogger } from "@/utils/logging/logger"
import { HostedAiProviderUnavailableError } from "@/utils/providers/provider-ref"
import { isPermanentRequestError } from "@/utils/request/retry-policy"
import { lineKey } from "@/utils/subtitles/line-key"
import { effectiveLookAheadMs } from "@/utils/subtitles/lookahead"
import { canAskAiForSentences } from "@/utils/subtitles/processor/ai-segmentation"
import {
  getSubtitlesPassLimits,
  shouldUseMachinePlaceholder,
  SubtitlesProviderNeedsReselectError,
  translateSubtitles,
  translateSubtitleWithMachine,
} from "@/utils/subtitles/processor/translator"
import { adPlayingAtom, subtitlesStore } from "./atoms"

const log = createLogger("subtitles/translation-coordinator")

export interface TranslationCoordinatorOptions {
  /** The lines to translate; one that is on screen may come before its time. */
  getFragments: () => SubtitlesFragment[]
  getVideoElement: () => HTMLVideoElement | null
  getCurrentState: () => SubtitlesState
  /** What cuts the captions into lines; null for captions shown as they come. */
  getCutter?: () => Pick<CaptionCutter, "askAbout" | "forgetFailures"> | null
  /** Whether the cutter may ask the AI where sentences end. Kept current from config while running. */
  canAskAiForSentences?: boolean
  onTranslated: (fragments: SubtitlesFragment[]) => void
  onStateChange: (state: SubtitlesState, data?: Omit<StateData, "state">) => void
  /** Limits for one pass (see `getSubtitlesPassLimits`); kept current from config while running. */
  batchLimits?: BatchQueueConfig
  /**
   * Whether a line about to show without its translation gets a machine one meanwhile (see
   * `shouldUseMachinePlaceholder`). Kept current from config while running.
   */
  machinePlaceholder?: boolean
  /** Translation holds: every machine translation goes, the one on screen included. */
  onMachineTranslationsDropped?: () => void
  /** Built-in AI refused a cue batch, a guest or a spent pool: translation holds (`hold`). */
  onBuiltInAiRefused?: (error: unknown) => void
}

/** Leading cues that fit the limits; always at least one, so an oversized cue still goes. */
function takeBatch(pending: SubtitlesFragment[], limits: BatchQueueConfig): SubtitlesFragment[] {
  const batch: SubtitlesFragment[] = []
  let characters = 0
  for (const fragment of pending) {
    if (batch.length >= limits.maxItemsPerBatch) break
    if (batch.length > 0 && characters + fragment.text.length > limits.maxCharactersPerBatch) break
    batch.push(fragment)
    characters += fragment.text.length
  }
  return batch
}

/**
 * Every batch after would fail the same way: Built-in AI refused, or its status says the
 * model can't run now, or the provider is gone or turned off, or the error is one no retry
 * gets past — an access denial, a wrong key, an empty balance, no permission, a wrong model
 * (`isPermanentRequestError`).
 */
function failsEveryBatch(error: unknown): boolean {
  return (
    getBuiltInAiRefusalKind(error) !== null ||
    error instanceof HostedAiProviderUnavailableError ||
    error instanceof SubtitlesProviderNeedsReselectError ||
    isPermanentRequestError(error)
  )
}

/** The provider subtitles use, by id, with its settings (none for Built-in AI). */
function subtitlesProviderOf(config: Config) {
  const { providerId } = config.videoSubtitles
  return {
    providerId,
    provider: config.providersConfig.find((provider) => provider.id === providerId),
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class TranslationCoordinator {
  // Lines by `lineKey`: a line stays known through a cut that leaves it out.
  /** Sent to the provider and not back yet. */
  private translating = new Set<string>()
  private translated = new Set<string>()
  /** A machine translation was asked for: once a line. */
  private machineAsked = new Set<string>()
  /**
   * Lines that failed since a batch last came back, with the error, and whether they still
   * wait out their 10 s: see `handleFailedBatch`. A batch coming back clears them all.
   */
  private failedLines = new Map<string, { error: unknown; waiting: boolean }>()
  /** Set by `hold`: nothing is sent until `retryFailed`. */
  private held = false
  /** False after stop(); blocks chained ticks and in-flight result application. */
  private active = false
  /** Bumped on stop() so in-flight batches cannot apply after stop/start. */
  private runId = 0
  private lastEmittedState: SubtitlesState = "idle"
  /** The error last shown for a failed cue: another cue's error replaces it. */
  private lastEmittedMessage: string | undefined
  private lastEmittedRequestId: string | undefined
  private videoContext: SubtitlesVideoContext = { videoTitle: "", subtitlesTextContent: "" }
  private listenersAttached = false
  /** Pending while a seek settles: see `handleSeeking`. */
  private seekSettleTimer: ReturnType<typeof setTimeout> | undefined
  /** Pending after a play, until the video has played on: see `handlePlay`. */
  private playRetryTimer: ReturnType<typeof setTimeout> | undefined

  private getFragments: () => SubtitlesFragment[]
  private getVideoElement: () => HTMLVideoElement | null
  private getCurrentState: () => SubtitlesState
  private getCutter: NonNullable<TranslationCoordinatorOptions["getCutter"]>
  private canAskAiForSentences: boolean
  private onTranslated: (fragments: SubtitlesFragment[]) => void
  private onStateChange: (state: SubtitlesState, data?: Omit<StateData, "state">) => void
  private onMachineTranslationsDropped: (() => void) | undefined
  private onBuiltInAiRefused: ((error: unknown) => void) | undefined
  private batchLimits: BatchQueueConfig
  private machinePlaceholder: boolean
  private unwatchConfig: (() => void) | null = null

  constructor(options: TranslationCoordinatorOptions) {
    this.batchLimits = options.batchLimits ?? DEFAULT_BATCH_CONFIG
    this.machinePlaceholder = options.machinePlaceholder ?? false
    this.getFragments = options.getFragments
    this.getVideoElement = options.getVideoElement
    this.getCurrentState = options.getCurrentState
    this.getCutter = options.getCutter ?? (() => null)
    this.canAskAiForSentences = options.canAskAiForSentences ?? false
    this.onTranslated = options.onTranslated
    this.onStateChange = options.onStateChange
    this.onMachineTranslationsDropped = options.onMachineTranslationsDropped
    this.onBuiltInAiRefused = options.onBuiltInAiRefused
  }

  start(videoContext?: SubtitlesVideoContext) {
    if (videoContext !== undefined) {
      this.videoContext = videoContext
    }

    const video = this.getVideoElement()
    if (!video) return

    this.active = true
    this.attachVideoListeners(video)
    this.watchProviderSettings()

    this.handleTranslationTick()
  }

  stop() {
    this.active = false
    this.runId += 1
    // What was on its way is void now (runId): a subsequent start() asks again.
    this.translating.clear()
    this.machineAsked.clear()
    this.detachVideoListeners()
    this.unwatchProviderSettings()
  }

  /** Kick a nearby pass without waiting for the next timeupdate (e.g. after an ad). */
  requestTick() {
    if (!this.active) return
    this.handleTranslationTick()
  }

  reset() {
    this.active = false
    this.runId += 1
    this.detachVideoListeners()
    this.unwatchProviderSettings()
    this.translating.clear()
    this.translated.clear()
    this.machineAsked.clear()
    this.failedLines.clear()
    this.held = false
    this.lastEmittedState = "idle"
    this.videoContext = { videoTitle: "", subtitlesTextContent: "" }
  }

  /**
   * Batch limits, Microsoft stand-ins and AI segmentation as `config` has them. The watcher below
   * keeps them current while running; a session resumed after subtitles were off passes the config it
   * resumes with, as a change made in between reached no watcher.
   */
  applyConfig(config: Config) {
    this.batchLimits = getSubtitlesPassLimits(config)
    this.machinePlaceholder = shouldUseMachinePlaceholder(config)
    this.canAskAiForSentences = canAskAiForSentences(config)
  }

  /**
   * Settings apply mid-video, as they already do for the background queue. A change of the
   * subtitles provider, another one or the same one changed (turned back on, say, here or on
   * a synced device), also lifts a hold, such as one on every cue Built-in AI refused: the
   * reader may have changed it just for them.
   */
  private watchProviderSettings() {
    if (this.unwatchConfig) return
    this.unwatchConfig = storage.watch<Config>(`local:${CONFIG_STORAGE_KEY}`, (next, previous) => {
      if (next === null) return
      const parsed = parseConfig(next).config
      this.applyConfig(parsed)
      const before = previous ? subtitlesProviderOf(parseConfig(previous).config) : null
      if (!dequal(subtitlesProviderOf(parsed), before)) {
        this.retryFailed()
      } else {
        // AI segmentation turned on over a paused video, which sends no timeupdate.
        this.requestTick()
      }
    })
  }

  private unwatchProviderSettings() {
    this.unwatchConfig?.()
    this.unwatchConfig = null
  }

  private attachVideoListeners(video: HTMLVideoElement) {
    if (this.listenersAttached) return
    video.addEventListener("timeupdate", this.handleTranslationTick)
    // From a seek starting, not from it ending: the new place is asked for while the player
    // may still buffer it, instead of after.
    video.addEventListener("seeking", this.handleSeeking)
    video.addEventListener("seeked", this.handleTranslationTick)
    video.addEventListener("play", this.handlePlay)
    globalThis.document?.addEventListener("visibilitychange", this.handleVisibilityChange)
    this.listenersAttached = true
  }

  private detachVideoListeners() {
    clearTimeout(this.seekSettleTimer)
    this.seekSettleTimer = undefined
    this.cancelPlayRetry()
    if (!this.listenersAttached) return
    const video = this.getVideoElement()
    if (video) {
      video.removeEventListener("timeupdate", this.handleTranslationTick)
      video.removeEventListener("seeking", this.handleSeeking)
      video.removeEventListener("seeked", this.handleTranslationTick)
      video.removeEventListener("play", this.handlePlay)
    }
    globalThis.document?.removeEventListener("visibilitychange", this.handleVisibilityChange)
    this.listenersAttached = false
  }

  /**
   * Log in, Upgrade, or fixing a key all happen in another tab, and nothing tells this one
   * when the reader has done it there: coming back is the cue to try the held cues again.
   * Still failing, they hold again, and the video isn't asked about twice.
   */
  private handleVisibilityChange = () => {
    if (this.held && document.visibilityState === "visible") {
      this.retryFailed()
    }
  }

  /**
   * Playing on after a pause is the other cue to try again: a reader who paused over the
   * error, with the captions gone under it, gets them back without turning subtitles off and
   * on. Only once the video has played on for `PLAY_RETRY_SETTLE_MS`, so play and pause in
   * quick succession send once at most. A batch sent meanwhile, such as the failed cues going
   * again at the end of their 10 s or on a return to the tab, makes it moot
   * (`sendNearbyBatches`). Still failing the same way, the cues hold again, and nothing more
   * is sent until the next play.
   */
  private handlePlay = () => {
    if (!this.hasFailed()) return
    this.cancelPlayRetry()
    this.playRetryTimer = setTimeout(() => {
      this.playRetryTimer = undefined
      const video = this.getVideoElement()
      // Paused again, or a batch that came back meanwhile sent what had failed.
      if (!video || video.paused || !this.hasFailed()) return
      this.retryFailed()
    }, PLAY_RETRY_SETTLE_MS)
  }

  private cancelPlayRetry() {
    clearTimeout(this.playRetryTimer)
    this.playRetryTimer = undefined
  }

  /** Stopped, nothing has: a play on a video it no longer follows leaves its cues alone. */
  private hasFailed(): boolean {
    return this.active && (this.held || this.failedLines.size > 0)
  }

  clearFailed() {
    this.getCutter()?.forgetFailures()
    this.failedLines.clear()
    this.held = false
  }

  /**
   * Lifts a hold, so the cues it held go out again, as after a switch away from a provider
   * that refused; failed cues go again too, without waiting out their 10 s. Sent now rather
   * than on the next timeupdate, which a paused video never sends; the tick also takes down
   * the error the hold left up.
   */
  retryFailed() {
    this.clearFailed()
    this.requestTick()
  }

  /**
   * Nothing is sent until a seek settles, `SEEK_SETTLE_MS` after it starts, and another seek
   * meanwhile starts the wait again. A held seek key then sends once, for where it lands:
   * each step is a whole seek of its own when the player is quick, so only time tells the
   * steps from separate seeks. Only requests wait: the badge or error follows at once.
   */
  private handleSeeking = () => {
    // A place the AI failed to cut is asked about again on a return to it.
    this.getCutter()?.forgetFailures()
    clearTimeout(this.seekSettleTimer)
    this.seekSettleTimer = setTimeout(() => {
      this.seekSettleTimer = undefined
      this.handleTranslationTick()
    }, SEEK_SETTLE_MS)
    this.handleTranslationTick()
  }

  private handleTranslationTick = () => {
    if (!this.active) return
    // Ad timeline can freeze or jump; do not translate against main-video cues mid-ad.
    if (subtitlesStore.get(adPlayingAtom)) return
    // Nothing goes out, and the error stays up, until the reader retries.
    if (this.held) return

    const video = this.getVideoElement()
    if (!video) return

    const currentTimeMs = video.currentTime * 1000
    const fragments = this.getFragments()

    this.updateLoadingStateAt(currentTimeMs, fragments)
    // A seek is settling: it sends once it has (`handleSeeking`).
    if (this.seekSettleTimer !== undefined) return

    if (this.canAskAiForSentences) {
      this.getCutter()?.askAbout(
        currentTimeMs,
        currentTimeMs + effectiveLookAheadMs(SEGMENT_LOOK_AHEAD_MS, video.playbackRate),
      )
    }
    this.sendNearbyBatches(currentTimeMs, fragments, video.playbackRate)
    if (this.machinePlaceholder) {
      this.sendMachineTranslations(currentTimeMs, fragments, video.playbackRate)
    }
  }

  /**
   * Every untranslated cue in the look-ahead window goes now, in full batches, and the
   * queue paces them: once a seek settles the new place is asked for at once, whatever the
   * old one still waits on. The window decides when to request, not how much — a batch takes
   * the cues after the window too, as topping up only the cues that just scrolled into it
   * sent one line per request during playback. A failed cue waits out its 10 s first. A
   * batch going out answers what a play's pending retry would ask, so that retry is dropped:
   * failing again at once, the cues would otherwise go a second time a moment later.
   */
  private sendNearbyBatches(
    currentTimeMs: number,
    fragments: SubtitlesFragment[],
    playbackRate: number | undefined,
  ) {
    const windowEndMs = currentTimeMs + effectiveLookAheadMs(TRANSLATE_LOOK_AHEAD_MS, playbackRate)
    const pending = fragments.filter((fragment) => {
      const key = lineKey(fragment)
      return (
        !this.translated.has(key) &&
        !this.translating.has(key) &&
        !this.failedLines.get(key)?.waiting &&
        // From what was on screen 5 s ago, a step back of most players.
        fragment.end > currentTimeMs - 5000
      )
    })

    while (pending.length > 0 && pending[0]!.start <= windowEndMs) {
      const batch = takeBatch(pending, this.batchLimits)
      pending.splice(0, batch.length)
      this.cancelPlayRetry()
      void this.translateBatch(batch)
    }
  }

  private async translateBatch(batch: SubtitlesFragment[]) {
    const runId = this.runId
    batch.forEach((f) => this.translating.add(lineKey(f)))

    try {
      const failures: { lines: SubtitlesFragment[]; error: Error }[] = []
      const translated = await translateSubtitles(
        batch,
        this.videoContext,
        undefined,
        (lines, error) => {
          failures.push({ lines, error })
        },
      )
      if (!this.isCurrentRun(runId)) return

      // The provider works: the failed cues go again at once (the tick below).
      this.failedLines.clear()
      const failed = new Set(failures.flatMap(({ lines }) => lines.map(lineKey)))
      const arrived = translated.filter((f) => !failed.has(lineKey(f)))
      arrived.forEach((f) => this.translated.add(lineKey(f)))
      this.onTranslated(arrived)
      // Lines that failed while the rest came back have failed all the same.
      failures.forEach(({ lines, error }) => this.handleFailedBatch(lines, error))
    } catch (error) {
      if (!this.isCurrentRun(runId)) return
      this.handleFailedBatch(batch, error)
    } finally {
      // Only the current generation may touch the bookkeeping or chain another tick.
      if (this.isCurrentRun(runId)) {
        batch.forEach((f) => this.translating.delete(lineKey(f)))
        // Sooner than the next timeupdate, which a paused video never sends: the cue on
        // screen may be resolved now, or have failed, and after a batch that came back, the
        // failed cues go again.
        this.requestTick()
      }
    }
  }

  /**
   * A failed batch's cues go again 10 s on, or as soon as another batch comes back, so a
   * provider that is down is asked every 10 s rather than in a loop. Meanwhile a failed cue
   * on screen shows the error in place of the captions (`updateLoadingStateAt`), and a batch
   * coming back takes it down. An error every batch after would repeat holds translation at
   * once instead (`hold`).
   */
  private handleFailedBatch(batch: SubtitlesFragment[], error: unknown) {
    if (failsEveryBatch(error)) {
      if (!this.held) {
        this.hold(error)
      }
      return
    }
    const failures = batch.map((f) => {
      const failure = { error, waiting: true }
      this.failedLines.set(lineKey(f), failure)
      return failure
    })
    // The timer ends the wait, and the next pass sends them, even if the video is paused by
    // then. Not the clock: a timer can fire a little ahead of it, and none would come after.
    setTimeout(() => {
      for (const failure of failures) {
        failure.waiting = false
      }
      this.requestTick()
    }, FAILED_BATCH_RETRY_MS)
  }

  /**
   * An error every batch after would repeat, such as a spent balance, a wrong key or a
   * provider that is gone: machine translations would cover it up for as long as the video
   * plays. So nothing is sent until the reader retries — back to the tab, or a change of the
   * provider — the machine translations go at once, and the error stays up in place of the
   * captions. The AI's lines are kept for when translation goes on.
   */
  private hold(error: unknown) {
    this.held = true
    this.machineAsked.clear()
    this.onMachineTranslationsDropped?.()
    this.lastEmittedState = "error"
    this.lastEmittedMessage = errorMessage(error)
    this.lastEmittedRequestId = getBuiltInAiRequestId(error)
    this.onStateChange("error", {
      message: this.lastEmittedMessage,
      requestId: this.lastEmittedRequestId,
      persistent: true,
    })
    if (getBuiltInAiRefusalKind(error)) {
      this.onBuiltInAiRefused?.(error)
    }
  }

  /**
   * A cue on screen, or about to be, without its translation gets a machine one meanwhile:
   * once a cue, and only filling the gap — the AI's replaces it (see the scheduler).
   */
  private sendMachineTranslations(
    currentTimeMs: number,
    fragments: SubtitlesFragment[],
    playbackRate: number | undefined,
  ) {
    const leadEndMs =
      currentTimeMs + effectiveLookAheadMs(MACHINE_PLACEHOLDER_LEAD_MS, playbackRate)
    for (const fragment of fragments) {
      if (fragment.start > leadEndMs) break
      const key = lineKey(fragment)
      if (fragment.end <= currentTimeMs || this.translated.has(key) || this.machineAsked.has(key)) {
        continue
      }
      this.machineAsked.add(key)
      void this.translateWithMachine(fragment)
    }
  }

  private async translateWithMachine(fragment: SubtitlesFragment) {
    const runId = this.runId
    let translation: string
    try {
      translation = await translateSubtitleWithMachine(fragment.text)
    } catch (error) {
      // The cue waits for the AI's translation instead.
      log.debug("Machine translation failed", { error })
      return
    }
    // Late for a hold, which took the machine translations down.
    if (!this.isCurrentRun(runId) || this.held || !translation) return
    this.onTranslated([{ ...fragment, translation, placeholder: "machine" }])
  }

  private isCurrentRun(runId: number): boolean {
    return this.active && runId === this.runId
  }

  private findActiveCue(timeMs: number, fragments: SubtitlesFragment[]): SubtitlesFragment | null {
    return fragments.find((f) => f.start <= timeMs && f.end > timeMs) ?? null
  }

  private isCueResolved(cue: SubtitlesFragment): boolean {
    // While held, no cue is on its way: none of them is loading.
    return this.held || this.translated.has(lineKey(cue))
  }

  private updateLoadingStateAt(timeMs: number, fragments: SubtitlesFragment[]) {
    const activeCue = this.findActiveCue(timeMs, fragments)

    // A failed cue shows the error until a batch comes back. Between two cues, the next one
    // decides, so the error does not flicker off and on at every gap.
    const cue = activeCue ?? fragments.find((f) => f.start > timeMs)
    const failure = cue && !this.isCueResolved(cue) ? this.failedLines.get(lineKey(cue)) : undefined
    if (failure) {
      const message = errorMessage(failure.error)
      // Each batch has an id of its own: the cue on screen shows its batch's.
      const requestId = getBuiltInAiRequestId(failure.error)
      if (
        this.lastEmittedState === "error" &&
        this.lastEmittedMessage === message &&
        this.lastEmittedRequestId === requestId
      ) {
        return
      }
      this.lastEmittedState = "error"
      this.lastEmittedMessage = message
      this.lastEmittedRequestId = requestId
      this.onStateChange("error", { message, requestId, persistent: true })
      return
    }

    if (activeCue) {
      const nextState: SubtitlesState = this.isCueResolved(activeCue) ? "idle" : "loading"
      if (nextState === this.lastEmittedState) return
      this.lastEmittedState = nextState
      this.onStateChange(nextState)
      return
    }

    // Gap / music intro / before first cue: never keep the corner loading badge up.
    // Adapter may have set "loading" before fragments were ready; lastEmittedState can
    // still be "idle" while the scheduler state remains "loading" — always clear it.
    if (this.lastEmittedState === "idle" && this.getCurrentState() !== "loading") {
      return
    }
    this.lastEmittedState = "idle"
    this.onStateChange("idle")
  }
}
