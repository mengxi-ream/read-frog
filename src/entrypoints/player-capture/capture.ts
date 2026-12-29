import type { AudioSourceFailure } from "@/utils/live-captions/protocol"
import { browser } from "#imports"
import { LIVE_AUDIO, PCM_WORKLET } from "@/utils/live-captions/protocol"
import { findPlayers, isPlaying, isUnreadable, playersToAdd } from "./players"

const LOOK_INTERVAL_MS = 1_000
/** An unreadable player this short is likely an ad, and what follows it may be readable. */
const AD_MAX_SEC = 120
/** How long only unreadable players may play before the reader is told. */
export const UNREADABLE_TIMEOUT_MS = 3_000

/** Not in TypeScript's DOM library, as Safari has none. */
type CapturablePlayer = HTMLMediaElement & { captureStream: () => MediaStream }

interface CaptureSink {
  onChunk: (pcm: ArrayBuffer) => void
  onPlaying: (playing: boolean) => void
  onFailed: (reason: AudioSourceFailure) => void
}

/** Feeds a player's sound to `target`, across the tracks it swaps when its media changes. */
function listenToPlayer(player: HTMLMediaElement, context: AudioContext, target: AudioNode) {
  const stream = (player as CapturablePlayer).captureStream()
  let nodes: AudioNode[] = []
  const disconnect = () => {
    for (const node of nodes) node.disconnect()
    nodes = []
  }
  const connect = () => {
    disconnect()
    nodes = stream.getAudioTracks().map((track) => {
      const node = context.createMediaStreamSource(new MediaStream([track]))
      node.connect(target)
      return node
    })
  }
  connect()
  // New media comes as a new track, and the old one goes quiet without ending.
  stream.addEventListener("addtrack", connect)
  stream.addEventListener("removetrack", connect)

  return () => {
    stream.removeEventListener("addtrack", connect)
    stream.removeEventListener("removetrack", connect)
    disconnect()
    for (const track of stream.getTracks()) track.stop()
  }
}

/** Reads what this frame's players play, mixed, until the returned function is called. */
export async function capturePlayers({ onChunk, onPlaying, onFailed }: CaptureSink) {
  const listening = new Map<HTMLMediaElement, () => void>()
  const context = new AudioContext({ sampleRate: LIVE_AUDIO.sampleRate })
  let timer: ReturnType<typeof setInterval> | undefined
  let playing: boolean | null = null
  let unreadableSince: number | null = null
  let stopped = false

  // Firefox holds an AudioContext back until the reader has clicked in the page.
  const resume = () => {
    if (context.state === "suspended") void context.resume()
  }
  const stop = () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    for (const release of listening.values()) release()
    listening.clear()
    document.removeEventListener("pointerup", resume, true)
    document.removeEventListener("keydown", resume, true)
    void context.close()
  }
  const fail = (reason: AudioSourceFailure) => {
    stop()
    onFailed(reason)
  }

  const look = (capture: AudioNode) => {
    const players = findPlayers()
    for (const [player, release] of listening) {
      if (player.isConnected || isPlaying(player)) continue
      release()
      listening.delete(player)
    }

    let isProtected = false
    for (const player of playersToAdd(players, new Set(listening.keys()))) {
      if (player.mediaKeys) {
        isProtected = true
        continue
      }
      try {
        listening.set(player, listenToPlayer(player, context, capture))
      } catch (error) {
        // Firefox's answer for protected media. Anything else may pass, as media not yet loaded.
        if (error instanceof DOMException && error.name === "NotSupportedError") isProtected = true
      }
    }

    const heard = [...listening.keys()].filter(isPlaying)
    if (isProtected && heard.length === 0) {
      fail("protected")
      return
    }
    if (playing !== heard.length > 0) {
      playing = heard.length > 0
      onPlaying(playing)
    }
    const unreadable =
      heard.length > 0 &&
      heard.every((player) => isUnreadable(player) && !(player.duration <= AD_MAX_SEC))
    unreadableSince = unreadable ? (unreadableSince ?? Date.now()) : null
    if (unreadableSince !== null && Date.now() - unreadableSince >= UNREADABLE_TIMEOUT_MS) {
      fail("silent_source")
    }
  }

  try {
    await context.audioWorklet.addModule(browser.runtime.getURL(PCM_WORKLET.path))
    const capture = new AudioWorkletNode(context, PCM_WORKLET.name, PCM_WORKLET.options)
    capture.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => onChunk(data)
    // Keeps chunks coming when no player is connected, so the session hears the silence.
    const silence = new ConstantSourceNode(context, { offset: 0 })
    silence.connect(capture)
    silence.start()
    document.addEventListener("pointerup", resume, true)
    document.addEventListener("keydown", resume, true)
    // Not awaited: held back, it settles only once the reader clicks.
    resume()
    look(capture)
    if (!stopped) timer = setInterval(() => look(capture), LOOK_INTERVAL_MS)
  } catch (error) {
    stop()
    throw error
  }
  return stop
}
