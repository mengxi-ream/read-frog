import type { AudioSourceFailure } from "./protocol"

/**
 * Where a session's audio comes from. Each browser brings its own: Chromium captures the tab in
 * the offscreen document, and Firefox reads the page's player from the frame that holds it.
 * Playing the sound back is the source's own business, as only some captures silence the tab,
 * and so is following a player that swaps its media: the session sees one run of chunks.
 */
export interface AudioSource {
  /** Resolves once audio is being read; rejects, with an `AudioSourceError` where it knows why. */
  start: (sink: AudioSourceSink) => Promise<void>
  /** Stops reading and gives the tab its sound back. Safe to call twice, or before `start` ends. */
  stop: () => void
}

export interface AudioSourceSink {
  /**
   * One `LIVE_AUDIO` chunk. Silent ones too: the session decides what to send. With it, what the
   * reader's microphone heard at the same time.
   */
  onChunk: (chunk: ArrayBuffer, microphone?: ArrayBuffer) => void
  /** Whether a microphone that was asked for is being read; says so again when that changes. */
  onMicrophone: (isHeard: boolean) => void
  /** The audio is gone for good, and not because of `stop`. */
  onEnded: (reason: "audio_ended" | AudioSourceFailure) => void
}

export class AudioSourceError extends Error {
  override name = "AudioSourceError"
  readonly reason: AudioSourceFailure

  constructor(reason: AudioSourceFailure) {
    super(`No audio to caption: ${reason}`)
    this.reason = reason
  }
}
