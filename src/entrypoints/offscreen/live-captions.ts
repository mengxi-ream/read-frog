import type {
  LiveCaptionsEvent,
  LiveCaptionsStartRequest,
  LiveCaptionsStats,
} from "@/utils/live-captions/protocol"
import { match } from "ts-pattern"
import { browser } from "#imports"
import { env } from "@/env"
import { onLiveCaptionsMessage, sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { chunkDbfs, createStreamClock, summarizeLag } from "@/utils/live-captions/metrics"
import { LIVE_AUDIO } from "@/utils/live-captions/protocol"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("offscreen/live-captions")

const LIVE_TRANSCRIPTION_PATH = "/live-transcription"
const PCM_WORKLET_PATH = "/live-captions/pcm-worklet.js"
const PCM_WORKLET_NAME = "pcm-capture"
const STATS_LOG_INTERVAL_MS = 10_000

/** What the server sends, as JSON text frames. */
type ServerMessage =
  | { type: "partial" | "final"; text: string; offsetMs: number; durationMs: number }
  | { type: "received"; audioMs: number }
  | { type: "error"; message: string }

interface CaptureSession {
  stop: (reason: string) => void
  stats: () => LiveCaptionsStats
}

const sessions = new Map<number, CaptureSession>()

function liveTranscriptionUrl({
  locale,
  transcribe,
}: Pick<LiveCaptionsStartRequest, "locale" | "transcribe">): URL {
  const url = new URL(
    env.WXT_LIVE_TRANSCRIPTION_URL ?? `${env.WXT_API_URL}${LIVE_TRANSCRIPTION_PATH}`,
  )
  url.protocol = url.protocol.replace("http", "ws")
  url.search = new URLSearchParams({ locale, transcribe: String(transcribe) }).toString()
  return url
}

function openSocket(url: URL): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    socket.addEventListener("open", () => resolve(socket), { once: true })
    socket.addEventListener(
      "error",
      () => reject(new Error(`Could not reach the transcription server at ${url.host}`)),
      { once: true },
    )
  })
}

function captureTabAudio(streamId: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    // Chrome's own constraint for a tabCapture stream id; the standard types do not know it.
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
  } as MediaStreamConstraints)
}

async function streamPcm({
  stream,
  onChunk,
}: {
  stream: MediaStream
  onChunk: (chunk: ArrayBuffer) => void
}): Promise<AudioContext> {
  // The context resamples to 16 kHz; the node's channel settings downmix to mono.
  const context = new AudioContext({ sampleRate: LIVE_AUDIO.sampleRate })
  await context.audioWorklet.addModule(browser.runtime.getURL(PCM_WORKLET_PATH))
  const capture = new AudioWorkletNode(context, PCM_WORKLET_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: "explicit",
    channelInterpretation: "speakers",
  })
  capture.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => onChunk(data)
  context.createMediaStreamSource(stream).connect(capture)
  await context.resume()
  return context
}

/**
 * Capturing a tab silences it, so its audio is played from here. A context of
 * its own: the capture context's 16 kHz would be heard.
 */
async function playBack(stream: MediaStream): Promise<AudioContext> {
  const context = new AudioContext()
  context.createMediaStreamSource(stream).connect(context.destination)
  await context.resume()
  return context
}

async function startCapture({
  tabId,
  streamId,
  locale,
  transcribe,
}: LiveCaptionsStartRequest & { streamId: string }): Promise<CaptureSession> {
  const socket = await openSocket(liveTranscriptionUrl({ locale, transcribe }))
  const stream = await captureTabAudio(streamId).catch((error: unknown) => {
    socket.close()
    throw error
  })
  const track = stream.getAudioTracks()[0]!
  const clock = createStreamClock()
  const lags = { partial: [] as number[], final: [] as number[] }
  let peakDbfs: number | null = null
  let serverReceivedMs: number | null = null

  const report = (event: LiveCaptionsEvent) => {
    void sendLiveCaptionsMessage("liveCaptionsRelay", { tabId, event }).catch(() => {})
  }

  socket.addEventListener("message", ({ data }: MessageEvent<string>) => {
    match(JSON.parse(data) as ServerMessage)
      .with({ type: "received" }, ({ audioMs }) => {
        serverReceivedMs = audioMs
      })
      .with({ type: "error" }, ({ message }) => log.error("transcription failed", { message }))
      .otherwise(({ type, text, ...span }) => {
        lags[type].push(clock.lagMs(span))
        report({ kind: type, text })
      })
  })

  const playback = await playBack(stream)
  const capture = await streamPcm({
    stream,
    onChunk: (chunk) => {
      const samples = new Int16Array(chunk)
      clock.track(samples)
      const level = chunkDbfs(samples)
      if (level !== null) peakDbfs = Math.max(peakDbfs ?? level, level)
      if (socket.readyState === WebSocket.OPEN) socket.send(chunk)
    },
  })
  // Tell the tab capture is live, so it shows something before the first result,
  // which Azure can take several seconds to return.
  report({ kind: "listening" })

  const stats = (): LiveCaptionsStats => {
    const snapshot = {
      tabId,
      capturedMs: Math.round(clock.capturedMs()),
      wallMs: clock.wallMs(),
      peakDbfs: peakDbfs === null ? null : Math.round(peakDbfs * 10) / 10,
      serverReceivedMs,
      socketState: socket.readyState,
      trackState: track.readyState,
      trackMuted: track.muted,
      partialLag: summarizeLag(lags.partial),
      finalLag: summarizeLag(lags.final),
    }
    peakDbfs = null
    return snapshot
  }
  // Debug level: it stays in this document's console and wakes no service worker.
  const statsLog = setInterval(() => log.debug("stats", { ...stats() }), STATS_LOG_INTERVAL_MS)

  const session: CaptureSession = {
    stats,
    stop: (reason) => {
      if (sessions.get(tabId) !== session) return
      sessions.delete(tabId)
      clearInterval(statsLog)
      log.debug("stopped", { reason, ...stats() })
      stream.getTracks().forEach((mediaTrack) => mediaTrack.stop())
      void capture.close()
      void playback.close()
      socket.close()
      report({ kind: "ended", reason })
    },
  }
  track.addEventListener("ended", () => session.stop("the tab's audio ended"))
  socket.addEventListener("close", () => session.stop("the transcription connection closed"))
  return session
}

export function setupLiveCaptionsCapture() {
  onLiveCaptionsMessage("liveCaptionsOffscreenStart", async ({ data }) => {
    try {
      sessions.get(data.tabId)?.stop("restarted")
      sessions.set(data.tabId, await startCapture(data))
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) }
    }
  })

  onLiveCaptionsMessage("liveCaptionsOffscreenStop", ({ data }) => {
    sessions.get(data.tabId)?.stop("stopped")
  })

  onLiveCaptionsMessage("liveCaptionsOffscreenStats", async () =>
    [...sessions.values()].map((session) => session.stats()),
  )
}
