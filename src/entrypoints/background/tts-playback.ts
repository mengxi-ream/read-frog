import type {
  TTSPlaybackStartRequest,
  TTSPlaybackStartResponse,
  TTSPlaybackStopReason,
  TTSPlaybackStopRequest,
} from "@/types/tts-playback"
import { createLogger } from "@/utils/logging/logger"
import { onMessage, sendMessage } from "@/utils/message"
import { DOMAudioPlaybackController } from "@/utils/tts-playback/dom-audio-controller"
import {
  ensureOffscreenDocument,
  hasChromeOffscreenApi,
  isClosedMessageChannelError,
  isMissingReceiverError,
} from "./offscreen-document"

const log = createLogger("background/tts-playback")

interface OffscreenPlaybackRun {
  requestId: string
  cancelled?: TTSPlaybackStopReason
}

interface TTSPlaybackAdapter {
  prepare: () => Promise<void>
  play: (request: TTSPlaybackStartRequest) => Promise<TTSPlaybackStartResponse>
  stop: (request: TTSPlaybackStopRequest) => Promise<void>
}

function hasBackgroundDOMAudioApi(): boolean {
  return (
    typeof Audio === "function" &&
    typeof Blob === "function" &&
    typeof URL.createObjectURL === "function"
  )
}

class ChromeOffscreenPlaybackAdapter implements TTSPlaybackAdapter {
  private activeRun: OffscreenPlaybackRun | null = null

  async prepare(): Promise<void> {
    await ensureOffscreenDocument("AUDIO_PLAYBACK")
  }

  async play(request: TTSPlaybackStartRequest): Promise<TTSPlaybackStartResponse> {
    if (this.activeRun) {
      this.activeRun.cancelled = "interrupted"
    }
    const run: OffscreenPlaybackRun = { requestId: request.requestId }
    this.activeRun = run

    try {
      await this.prepare()
      if (run.cancelled) {
        return { ok: false, reason: run.cancelled }
      }

      // Latest request wins: always stop any in-progress playback first.
      await this.stopOffscreen({ reason: "interrupted" })
      if (run.cancelled) {
        return { ok: false, reason: run.cancelled }
      }

      try {
        return await sendMessage("ttsOffscreenPlay", request)
      } catch (error) {
        // The document was gone before the message arrived, or closed while it
        // was waiting. Chrome closes an AUDIO_PLAYBACK document after 30 s
        // without sound, and sound cancels that timer, so a speech chunk that
        // was cut off by it had not been heard yet: playing it again is safe.
        if (!isMissingReceiverError(error) && !isClosedMessageChannelError(error)) {
          throw error
        }

        if (run.cancelled) {
          return { ok: false, reason: run.cancelled }
        }

        log.warn("[TTSPlayback] offscreen document missing or closed, retrying once", { error })

        await this.prepare()
        if (run.cancelled) {
          return { ok: false, reason: run.cancelled }
        }

        // Awaited so the cleanup below runs when the retry ends, not when it starts.
        return await sendMessage("ttsOffscreenPlay", request)
      }
    } finally {
      if (this.activeRun === run) {
        this.activeRun = null
      }
    }
  }

  async stop(request: TTSPlaybackStopRequest): Promise<void> {
    const run = this.activeRun
    if (run && (!request.requestId || request.requestId === run.requestId)) {
      run.cancelled = request.reason ?? "stopped"
      this.activeRun = null
    }

    await this.stopOffscreen(request)
  }

  private async stopOffscreen(request: TTSPlaybackStopRequest): Promise<void> {
    try {
      await sendMessage("ttsOffscreenStop", request)
    } catch (error) {
      if (!isMissingReceiverError(error) && !isClosedMessageChannelError(error)) {
        throw error
      }
    }
  }
}

class BackgroundDOMAudioPlaybackAdapter implements TTSPlaybackAdapter {
  private readonly controller = new DOMAudioPlaybackController(
    "Failed to play audio in background page",
  )

  async prepare(): Promise<void> {
    if (!hasBackgroundDOMAudioApi()) {
      throw new Error("DOM Audio playback is unavailable in background context")
    }
  }

  async play(request: TTSPlaybackStartRequest): Promise<TTSPlaybackStartResponse> {
    await this.prepare()
    return this.controller.play(request)
  }

  async stop(request: TTSPlaybackStopRequest): Promise<void> {
    this.controller.stop(request)
  }
}

class UnsupportedPlaybackAdapter implements TTSPlaybackAdapter {
  constructor(private readonly browserName: string) {}

  async prepare(): Promise<void> {
    throw new Error(`TTS playback is not supported in ${this.browserName}`)
  }

  async play(): Promise<TTSPlaybackStartResponse> {
    await this.prepare()
    return { ok: false, reason: "stopped" }
  }

  async stop(): Promise<void> {}
}

function createTTSPlaybackAdapter(): TTSPlaybackAdapter {
  if (hasChromeOffscreenApi()) {
    return new ChromeOffscreenPlaybackAdapter()
  }

  if (hasBackgroundDOMAudioApi()) {
    return new BackgroundDOMAudioPlaybackAdapter()
  }

  return new UnsupportedPlaybackAdapter(import.meta.env.BROWSER)
}

export function setupTTSPlaybackMessageHandlers() {
  const adapter = createTTSPlaybackAdapter()

  onMessage("ttsPlaybackPrepare", async () => {
    await adapter.prepare()
    return { ok: true as const }
  })

  onMessage("ttsPlaybackStart", async (message) => {
    return adapter.play(message.data)
  })

  onMessage("ttsPlaybackStop", async (message) => {
    try {
      await adapter.stop({
        requestId: message.data.requestId,
        reason: message.data.reason ?? "stopped",
      })
    } catch (error) {
      log.warn("[TTSPlayback] stop failed", { error })
      throw error
    }

    return { ok: true as const }
  })
}
