import type { LiveCaptionsCapture, LiveCaptionsLanguage } from "@/utils/live-captions/protocol"
import type { LiveCaptionsSession } from "@/utils/live-captions/session"
import { env } from "@/env"
import { AudioSourceError } from "@/utils/live-captions/audio-source"
import { onLiveCaptionsMessage, sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { createLiveCaptionsSession } from "@/utils/live-captions/session"
import { createLogger } from "@/utils/logging/logger"
import { createTabAudioSource } from "./tab-audio-source"

const log = createLogger("offscreen/live-captions")

const LIVE_TRANSCRIPTION_PATH = "/live-transcription"
const STATS_LOG_INTERVAL_MS = 10_000

interface RunningSession {
  tabId: number
  session: LiveCaptionsSession
}

let running: RunningSession | null = null

function liveTranscriptionUrl(language: LiveCaptionsLanguage): URL {
  const url = new URL(
    env.WXT_LIVE_TRANSCRIPTION_URL ?? `${env.WXT_API_URL}${LIVE_TRANSCRIPTION_PATH}`,
  )
  url.protocol = url.protocol.replace("http", "ws")
  url.search = new URLSearchParams({ language }).toString()
  return url
}

async function startSession({
  tabId,
  language,
  streamId,
}: LiveCaptionsCapture & { streamId: string }) {
  // Debug level: it stays in this document's console and wakes no service worker.
  const statsLog = setInterval(() => log.debug("stats", session.stats()), STATS_LOG_INTERVAL_MS)
  const release = () => {
    clearInterval(statsLog)
    if (running?.session === session) running = null
  }
  const session: LiveCaptionsSession = createLiveCaptionsSession({
    source: createTabAudioSource(streamId),
    language,
    connect: (spoken) => new WebSocket(liveTranscriptionUrl(spoken)),
    onEvent: (event) => {
      if (event.kind === "ended") {
        log.debug("ended", { reason: event.reason, ...session.stats() })
        release()
      }
      void sendLiveCaptionsMessage("liveCaptionsRelay", { tabId, event }).catch(() => {})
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

export function setupLiveCaptionsCapture() {
  onLiveCaptionsMessage("liveCaptionsOffscreenStart", async ({ data }) => {
    try {
      await startSession(data)
      return { ok: true as const }
    } catch (error) {
      log.warn("capture failed", { error })
      return {
        ok: false as const,
        error: error instanceof AudioSourceError ? error.reason : ("failed" as const),
      }
    }
  })

  onLiveCaptionsMessage("liveCaptionsOffscreenStop", ({ data }) => {
    running?.session.stop(data.reason)
  })

  onLiveCaptionsMessage("liveCaptionsOffscreenLanguage", ({ data }) => {
    running?.session.setLanguage(data.language)
  })

  onLiveCaptionsMessage("liveCaptionsOffscreenState", () =>
    running ? { tabId: running.tabId, ...running.session.state() } : null,
  )
}
