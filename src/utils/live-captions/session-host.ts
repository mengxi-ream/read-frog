import type { AudioSource } from "./audio-source"
import type {
  LiveCaptionsCapture,
  LiveCaptionsEndReason,
  LiveCaptionsEvent,
  LiveCaptionsLanguage,
  LiveCaptionsStartResponse,
  LiveCaptionsState,
} from "./protocol"
import type { LiveCaptionsSession } from "./session"
import { env } from "@/env"
import { createLogger } from "@/utils/logging/logger"
import { AudioSourceError } from "./audio-source"
import { authFrame } from "./protocol"
import { createLiveCaptionsSession } from "./session"

const log = createLogger("live-captions/session-host")

const LIVE_TRANSCRIPTION_PATH = "/live-transcription"
const STATS_LOG_INTERVAL_MS = 10_000

function liveTranscriptionUrl(language: LiveCaptionsLanguage): URL {
  const url = new URL(
    env.WXT_LIVE_TRANSCRIPTION_URL ?? `${env.WXT_API_URL}${LIVE_TRANSCRIPTION_PATH}`,
  )
  url.protocol = url.protocol.replace("http", "ws")
  url.search = new URLSearchParams({ language }).toString()
  return url
}

export interface LiveCaptionsHost {
  /** Ends the running session, if any, once there is a new one for a stop to reach. */
  start: (capture: LiveCaptionsCapture, source: AudioSource) => Promise<LiveCaptionsStartResponse>
  stop: (reason: LiveCaptionsEndReason) => void
  setLanguage: (language: LiveCaptionsLanguage) => void
  state: () => LiveCaptionsState | null
}

/** Runs the one session there is, in whichever extension page this browser lets it live. */
export function createLiveCaptionsHost(
  onEvent: (tabId: number, event: LiveCaptionsEvent) => void,
): LiveCaptionsHost {
  let running: { tabId: number; session: LiveCaptionsSession } | null = null

  async function startSession(
    { tabId, language, sessionTokens }: LiveCaptionsCapture,
    source: AudioSource,
  ) {
    // Debug level: it stays in this page's console and wakes no service worker.
    const statsLog = setInterval(() => log.debug("stats", session.stats()), STATS_LOG_INTERVAL_MS)
    const release = () => {
      clearInterval(statsLog)
      if (running?.session === session) running = null
    }
    const session: LiveCaptionsSession = createLiveCaptionsSession({
      source,
      language,
      connect: (spoken) => {
        const socket = new WebSocket(liveTranscriptionUrl(spoken))
        socket.addEventListener("open", () => socket.send(authFrame(sessionTokens)))
        return socket
      },
      onEvent: (event) => {
        if (event.kind === "ended") {
          log.debug("ended", { reason: event.reason, ...session.stats() })
          release()
        }
        onEvent(tabId, event)
      },
    })
    // From here on a stop reaches it, though it has yet to get its audio.
    running?.session.stop("replaced")
    running = { tabId, session }
    try {
      await session.start()
    } catch (error) {
      release()
      throw error
    }
  }

  return {
    async start(capture, source) {
      try {
        await startSession(capture, source)
        return { ok: true }
      } catch (error) {
        log.warn("capture failed", { error })
        return { ok: false, error: error instanceof AudioSourceError ? error.reason : "failed" }
      }
    },
    stop: (reason) => running?.session.stop(reason),
    setLanguage: (language) => running?.session.setLanguage(language),
    state: () => (running ? { tabId: running.tabId, ...running.session.state() } : null),
  }
}
