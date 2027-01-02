import type { AudioSource } from "./audio-source"
import type {
  LiveCaptionsEndReason,
  LiveCaptionsEvent,
  LiveCaptionsMicrophone,
  LiveCaptionsState,
  ServerMessage,
  TranscriptMessage,
} from "./protocol"
import { match } from "ts-pattern"
import { createStartMarks, createStreamClock, summarizeLag } from "./metrics"
import { encodeAudioFrame, LIVE_AUDIO, STOP_FRAME } from "./protocol"
import { parseServerMessage } from "./server-messages"
import { createSilenceGate, MICROPHONE_SILENCE_DBFS } from "./silence-gate"

/** How long a stop waits for the server to finish the last sentence. */
export const STOP_TIMEOUT_MS = 3_000
/** Waits before each new try; when they run out, the session ends. */
export const RECONNECT_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000] as const
/** A connection open this long worked, even if nothing was said: the tries start over. */
export const STABLE_CONNECTION_MS = 30_000
/**
 * How long after the start nothing heard yet does not count as a silent tab: the first sound of a
 * tab that plays takes a moment to get here.
 */
export const FIRST_SOUND_WAIT_MS = 5_000
/** Audio held while no connection is open, 4 s; the oldest goes first. */
export const MAX_HELD_CHUNKS = 4_000 / LIVE_AUDIO.chunkMs
const BYTES_PER_SECOND = LIVE_AUDIO.sampleRate * LIVE_AUDIO.bytesPerSample
/**
 * How far captions may fall behind on a network too slow to keep up: 6 s, which leaves what was
 * held 2 s to go out in. Past it audio is skipped until 1 s is left, so that one stretch is lost
 * and not a piece of every word.
 */
export const MAX_UNSENT_BYTES = 6 * BYTES_PER_SECOND
export const RESUME_UNSENT_BYTES = BYTES_PER_SECOND

/** What goes out together. */
interface Frame {
  tab: ArrayBuffer | null
  microphone: ArrayBuffer | null
}

/** Both ran up to now, so they are paired from the end. */
function toFrames(tab: ArrayBuffer[], microphone: ArrayBuffer[]): Frame[] {
  const length = Math.max(tab.length, microphone.length)
  return Array.from({ length }, (_, index) => ({
    tab: tab[index - length + tab.length] ?? null,
    microphone: microphone[index - length + microphone.length] ?? null,
  }))
}

export interface LiveCaptionsSession {
  /** Rejects when the audio can't be read, and then sends no `ended`. */
  start: () => Promise<void>
  /** "stopped" lets the last sentence finish; any other reason ends at once. */
  stop: (reason: LiveCaptionsEndReason) => void
  /** Nothing the reader says is sent while it is muted. */
  muteMicrophone: (isMuted: boolean) => void
  state: () => Omit<LiveCaptionsState, "tabId">
  stats: () => Record<string, unknown>
}

/** Sends one source's audio to the server and reports what comes back, across lost connections. */
export function createLiveCaptionsSession({
  source,
  connect,
  microphone: hasMicrophone = false,
  onEvent,
}: {
  source: AudioSource
  /** Called again for each new connection. */
  connect: () => WebSocket
  /** The source reads one, and `connect` asks the server to tell it from the tab. */
  microphone?: boolean
  /** `ended` comes once, last. */
  onEvent: (event: LiveCaptionsEvent) => void
}): LiveCaptionsSession {
  const gate = createSilenceGate()
  const microphoneGate = createSilenceGate(MICROPHONE_SILENCE_DBFS)
  const clock = createStreamClock()
  const mark = createStartMarks()
  const lags = { partial: [] as number[], final: [] as number[] }
  let phase: LiveCaptionsState["phase"] = "connecting"
  let remainingSec: number | null = null
  let socket: WebSocket | null = null
  /** The server has said it is ready on this socket, so audio goes out as it comes. */
  let sending = false
  let held: Frame[] = []
  let failures = 0
  /** When this connection became ready. */
  let readyAt: number | null = null
  let wasReady = false
  let hasHeard = false
  const lastPartials = new Map<
    TranscriptMessage["source"],
    Omit<TranscriptMessage, "type" | "offsetMs" | "durationMs">
  >()
  let isMicrophoneHeard = true
  let isMicrophoneMuted = false
  /** Until the server is ready, what the reader says is held like the rest. */
  let takesMicrophone = true
  /** Whether frames begin with what they hold, which the server says apart from that. */
  let marksFrames = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let skipped = false
  let ended = false

  const finish = (reason: LiveCaptionsEndReason) => {
    if (ended) return
    ended = true
    clearTimeout(timer)
    source.stop()
    held = []
    const last = socket
    socket = null
    last?.close()
    onEvent({ kind: "ended", reason })
  }

  const getMicrophone = (): LiveCaptionsMicrophone | undefined => {
    if (!hasMicrophone) return undefined
    if (!isMicrophoneHeard || !takesMicrophone) return "unavailable"
    return isMicrophoneMuted ? "muted" : "on"
  }
  const tellMicrophone = () => {
    const state = getMicrophone()
    // Before that, a new run of captions would forget it.
    if (state && wasReady && !ended) onEvent({ kind: "microphone", state })
  }

  /** The server's word on these sentences is lost with the connection: keep what it had. */
  const keepLastPartials = () => {
    for (const partial of lastPartials.values()) onEvent({ kind: "final", ...partial })
    lastPartials.clear()
  }

  const reconnect = () => {
    socket = null
    sending = false
    if (readyAt !== null && Date.now() - readyAt >= STABLE_CONNECTION_MS) failures = 0
    readyAt = null
    keepLastPartials()
    if (phase === "stopping") {
      finish("stopped")
      return
    }
    // A server never reached is likely down, so the reader is told sooner.
    const delay = RECONNECT_DELAYS_MS[failures]
    if (delay === undefined || (!wasReady && failures > 1)) {
      finish("connection_lost")
      return
    }
    failures++
    if (wasReady && phase !== "reconnecting") {
      phase = "reconnecting"
      onEvent({ kind: "reconnecting" })
    }
    timer = setTimeout(open, delay)
  }

  const sendFrame = ({ tab, microphone }: Frame) => {
    const said = takesMicrophone ? microphone : null
    if (!tab && !said) return
    socket?.send(marksFrames ? encodeAudioFrame(tab, said) : tab!)
  }

  const sendHeld = () => {
    sending = true
    if (held.length > 0) {
      mark("first-sent")
      clock.track(held.filter(({ tab }) => tab).length, true)
    }
    for (const frame of held) sendFrame(frame)
    held = []
  }

  const handle = (message: ServerMessage) => {
    match(message)
      .with({ type: "ready" }, (ready) => {
        remainingSec = ready.remainingSec
        // Not yet a reason to start the tries over: a failing server may drop each one here.
        readyAt = Date.now()
        mark("ready")
        phase = "listening"
        onEvent({
          kind: "listening",
          resumed: wasReady,
          ...(ready.translates && { translates: true }),
        })
        wasReady = true
        marksFrames = hasMicrophone && ready.microphone === true
        takesMicrophone = marksFrames && ready.translates === true
        tellMicrophone()
        sendHeld()
      })
      .with({ type: "translation" }, ({ type: kind, ...said }) => onEvent({ kind, ...said }))
      .with({ type: "usage" }, (usage) => {
        remainingSec = usage.remainingSec
      })
      .with({ type: "ended" }, (end) => {
        remainingSec = end.remainingSec ?? remainingSec
        if (end.reason === "server_shutdown") {
          const closing = socket
          reconnect()
          closing?.close()
        } else {
          finish(end.reason)
        }
      })
      .with({ type: "partial" }, { type: "final" }, ({ type, offsetMs, durationMs, ...said }) => {
        failures = 0
        mark(`first-${type}`)
        if (type === "partial") lastPartials.set(said.source, said)
        else lastPartials.delete(said.source)
        // The clock knows when the tab was heard.
        if (!said.source) lags[type].push(clock.lagMs({ offsetMs, durationMs }))
        onEvent({ kind: type, ...said })
      })
      .exhaustive()
  }

  function open() {
    const opened = connect()
    socket = opened
    skipped = false
    clock.reset()
    opened.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      const message = socket === opened ? parseServerMessage(data) : null
      if (message) handle(message)
    })
    // An error is always followed by a close.
    opened.addEventListener("close", () => {
      if (socket === opened) reconnect()
    })
  }

  const onChunk = (chunk: ArrayBuffer, said?: ArrayBuffer) => {
    if (ended || phase === "stopping") return
    const afterGap = gate.isSilent() || skipped
    const chunks = gate.push(chunk)
    // Muted in the middle of a sentence, the recognizer still has to hear the pause that ends it.
    const audible = getMicrophone() === "on" ? said : new ArrayBuffer(chunk.byteLength)
    const frames = toFrames(chunks, hasMicrophone && audible ? microphoneGate.push(audible) : [])
    if (frames.length === 0) return
    hasHeard = true
    mark("first-sound")
    if (!socket || !sending) {
      held = [...held, ...frames].slice(-MAX_HELD_CHUNKS)
      return
    }
    skipped = socket.bufferedAmount > (skipped ? RESUME_UNSENT_BYTES : MAX_UNSENT_BYTES)
    if (skipped) return
    mark("first-sent")
    if (chunks.length > 0) clock.track(chunks.length, afterGap || clock.sentMs() === 0)
    for (const frame of frames) sendFrame(frame)
  }

  const isSilent = () =>
    gate.isSilent() &&
    microphoneGate.isSilent() &&
    (hasHeard || (readyAt !== null && Date.now() - readyAt >= FIRST_SOUND_WAIT_MS))

  return {
    async start() {
      mark("start")
      // Together, not one after the other: what is heard before the server is ready is held.
      open()
      try {
        await source.start({
          onChunk,
          onEnded: finish,
          onMicrophone: (isHeard) => {
            isMicrophoneHeard = isHeard
            tellMicrophone()
          },
        })
        mark("audio-open")
        if (!ended && phase === "connecting") onEvent({ kind: "connecting" })
      } catch (error) {
        // Stopped meanwhile, which is not the source failing.
        if (ended || phase === "stopping") return
        ended = true
        clearTimeout(timer)
        source.stop()
        const opened = socket
        socket = null
        opened?.close()
        throw error
      }
    },
    stop(reason) {
      if (ended) return
      if (phase === "stopping") {
        // The reader stopped it already; whatever this is only cuts the last sentence short.
        if (reason !== "stopped") finish("stopped")
        return
      }
      if (reason !== "stopped") {
        finish(reason)
        return
      }
      // Nothing is said that the server could still finish.
      if (!socket || !sending) {
        finish("stopped")
        return
      }
      phase = "stopping"
      source.stop()
      socket.send(STOP_FRAME)
      timer = setTimeout(() => finish("stopped"), STOP_TIMEOUT_MS)
    },
    muteMicrophone(isMuted) {
      isMicrophoneMuted = isMuted
      tellMicrophone()
    },
    state: () => ({ phase, silent: isSilent(), remainingSec, microphone: getMicrophone() }),
    stats: () => ({
      phase,
      sentMs: clock.sentMs(),
      held: held.length,
      partialLag: summarizeLag(lags.partial),
      finalLag: summarizeLag(lags.final),
    }),
  }
}
