import type { AudioSource } from "./audio-source"
import type {
  LiveCaptionsCapture,
  LiveCaptionsEndReason,
  LiveCaptionsEvent,
  LiveCaptionsStart,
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
/** How long a connection made ahead of a start waits for it. */
export const WARM_MS = 30_000

function liveTranscriptionUrl({ translateTo, microphone }: LiveCaptionsStart): URL {
  const url = new URL(
    env.WXT_LIVE_TRANSCRIPTION_URL ?? `${env.WXT_API_URL}${LIVE_TRANSCRIPTION_PATH}`,
  )
  url.protocol = url.protocol.replace("http", "ws")
  if (translateTo) url.searchParams.set("translateTo", translateTo)
  if (microphone) url.searchParams.set("microphone", "1")
  return url
}

function openSocket(start: LiveCaptionsStart): WebSocket {
  const socket = new WebSocket(liveTranscriptionUrl(start))
  socket.addEventListener("open", () => socket.send(authFrame(start.sessionTokens)))
  return socket
}

/** One connection made before it is needed, since connecting takes longer than a word. */
function createWarmSocket() {
  let warm: {
    socket: WebSocket
    purpose: string
    received: unknown[]
    release: () => void
  } | null = null
  const getPurpose = ({ sessionTokens, translateTo, microphone }: LiveCaptionsStart) =>
    JSON.stringify([sessionTokens, translateTo, microphone])

  const drop = () => {
    const dropped = warm
    dropped?.release()
    dropped?.socket.close()
  }

  return {
    drop,
    open(start: LiveCaptionsStart) {
      const purpose = getPurpose(start)
      if (warm?.purpose === purpose) return
      drop()
      const socket = openSocket(start)
      const received: unknown[] = []
      const keep = ({ data }: MessageEvent<unknown>) => void received.push(data)
      const timer = setTimeout(drop, WARM_MS)
      const release = () => {
        warm = null
        clearTimeout(timer)
        socket.removeEventListener("message", keep)
        socket.removeEventListener("close", release)
      }
      socket.addEventListener("message", keep)
      socket.addEventListener("close", release)
      warm = { socket, purpose, received, release }
    },
    /** The connection, if there is one for this. What it has received comes again. */
    take(start: LiveCaptionsStart): WebSocket | null {
      if (warm?.purpose !== getPurpose(start)) {
        drop()
        return null
      }
      const { socket, received, release } = warm
      release()
      // Once the taker listens, and before anything newer.
      queueMicrotask(() => {
        for (const data of received) socket.dispatchEvent(new MessageEvent("message", { data }))
      })
      return socket
    },
  }
}

export interface LiveCaptionsHost {
  /** Connects ahead of a start that is likely. Does nothing while a session runs. */
  warm: (start: LiveCaptionsStart) => void
  /** Ends the running session, if any, once there is a new one for a stop to reach. */
  start: (capture: LiveCaptionsCapture, source: AudioSource) => Promise<LiveCaptionsStartResponse>
  stop: (reason: LiveCaptionsEndReason) => void
  muteMicrophone: (isMuted: boolean) => void
  state: () => LiveCaptionsState | null
}

/** Runs the one session there is, in whichever extension page this browser lets it live. */
export function createLiveCaptionsHost(
  onEvent: (tabId: number, event: LiveCaptionsEvent) => void,
): LiveCaptionsHost {
  let running: { tabId: number; session: LiveCaptionsSession } | null = null
  const warmSocket = createWarmSocket()
  /** Outlives a session that another replaces: a reader who muted it expects it to stay so. */
  let isMicrophoneMuted = false

  async function startSession({ tabId, ...start }: LiveCaptionsCapture, source: AudioSource) {
    // Debug level: it stays in this page's console and wakes no service worker.
    const statsLog = setInterval(() => log.debug("stats", session.stats()), STATS_LOG_INTERVAL_MS)
    const release = () => {
      clearInterval(statsLog)
      if (running?.session === session) running = null
    }
    const session: LiveCaptionsSession = createLiveCaptionsSession({
      source,
      microphone: start.microphone,
      connect: () => warmSocket.take(start) ?? openSocket(start),
      onEvent: (event) => {
        if (event.kind === "ended") {
          log.debug("ended", { reason: event.reason, ...session.stats() })
          release()
          if (event.reason === "stopped") isMicrophoneMuted = false
        }
        onEvent(tabId, event)
      },
    })
    // From here on a stop reaches it, though it has yet to get its audio.
    running?.session.stop("replaced")
    running = { tabId, session }
    if (isMicrophoneMuted) session.muteMicrophone(true)
    try {
      await session.start()
    } catch (error) {
      release()
      throw error
    }
  }

  return {
    warm(start) {
      if (!running) warmSocket.open(start)
    },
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
    muteMicrophone(isMuted) {
      isMicrophoneMuted = isMuted
      running?.session.muteMicrophone(isMuted)
    },
    state: () => (running ? { tabId: running.tabId, ...running.session.state() } : null),
  }
}
