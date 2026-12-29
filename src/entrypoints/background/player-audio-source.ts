import type { Browser } from "#imports"
import type { AudioSource } from "@/utils/live-captions/audio-source"
import type { PlayerFrameReport, PlayerPortMessage } from "@/utils/live-captions/player-port"
import { match } from "ts-pattern"
import { browser } from "#imports"
import { AudioSourceError } from "@/utils/live-captions/audio-source"
import {
  PLAYER_CAPTURE_SCRIPT,
  PLAYER_PORT_NAME,
  PLAYER_READINESS,
} from "@/utils/live-captions/player-port"

/** How soon to look for a player elsewhere in the tab once this one goes quiet; doubles up to the longest. */
export const LOOK_AGAIN_MS = 2_000
export const MAX_LOOK_AGAIN_MS = 16_000
/** How often to look for a frame in place of one that is gone, as an embed that reloads. */
export const RECONNECT_MS = 500
/** How long a frame may take to start reading, however many are tried. */
export const FRAME_TIMEOUT_MS = 10_000

interface PlayerFrame extends PlayerFrameReport {
  frameId: number
}

function isBetter(a: PlayerFrame, b: PlayerFrame): boolean {
  const byReadiness = PLAYER_READINESS.indexOf(a.readiness) - PLAYER_READINESS.indexOf(b.readiness)
  return (byReadiness || a.area - b.area) > 0
}

/** The frame of the tab to listen to, or null when none has a player. Readies each to be connected to. */
export async function findPlayerFrame(tabId: number): Promise<PlayerFrame | null> {
  const injections = await browser.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: [PLAYER_CAPTURE_SCRIPT],
  })
  let best: PlayerFrame | null = null
  for (const { frameId, result } of injections) {
    if (!result) continue
    const frame = { frameId, ...(result as PlayerFrameReport) }
    if (!best || isBetter(frame, best)) best = frame
  }
  return best
}

/**
 * The players of one frame, which `captureStream` leaves playing as they were, so nothing is
 * played back. Follows the sound to another frame, as when an ad in the page gives way to an
 * embedded stream.
 */
export function createPlayerAudioSource(tabId: number, firstFrameId: number): AudioSource {
  let port: Browser.runtime.Port | null = null
  let frameId = firstFrameId
  let stopped = false
  let lookTimer: ReturnType<typeof setTimeout> | undefined
  let frameTimer: ReturnType<typeof setTimeout> | undefined
  let settleStart = () => {}

  const stop = () => {
    stopped = true
    clearTimeout(lookTimer)
    clearTimeout(frameTimer)
    port?.disconnect()
    port = null
    settleStart()
  }

  return {
    start: ({ onChunk, onEnded }) =>
      new Promise<void>((resolve, reject) => {
        settleStart = resolve
        let started = false
        let playing = true
        let lookDelay = LOOK_AGAIN_MS

        const fail = (reason: Parameters<typeof onEnded>[0]) => {
          if (stopped) return
          if (!started) {
            // The type has no reason for a frame that never answered: the reader is told it failed.
            reject(reason === "audio_ended" ? new Error(reason) : new AudioSourceError(reason))
          }
          stop()
          if (started) onEnded(reason)
        }

        const lookIn = (delay: number) => {
          clearTimeout(lookTimer)
          lookTimer = setTimeout(() => void lookAgain(), delay)
        }
        const lookWhileQuiet = () => {
          lookIn(lookDelay)
          lookDelay = Math.min(lookDelay * 2, MAX_LOOK_AGAIN_MS)
        }

        async function lookAgain() {
          const from = port
          const found = await findPlayerFrame(tabId).catch(() => null)
          // Stopped, or the frame went while this looked.
          if (stopped || port !== from) return
          if (!from) {
            if (found) listenTo(found.frameId)
            else lookIn(RECONNECT_MS)
          } else if (!playing) {
            if (found?.readiness === "audible" && found.frameId !== frameId) listenTo(found.frameId)
            else lookWhileQuiet()
          }
        }

        const awaitFrame = () => {
          frameTimer ??= setTimeout(() => fail("audio_ended"), FRAME_TIMEOUT_MS)
        }

        function listenTo(nextFrameId: number) {
          clearTimeout(lookTimer)
          awaitFrame()
          port?.disconnect()
          frameId = nextFrameId
          playing = true
          lookDelay = LOOK_AGAIN_MS
          const opened = browser.tabs.connect(tabId, { name: PLAYER_PORT_NAME, frameId })
          port = opened
          opened.onMessage.addListener((received: PlayerPortMessage) => {
            if (port !== opened) return
            match(received)
              .with({ type: "chunk" }, ({ pcm }) => onChunk(pcm))
              .with({ type: "started" }, () => {
                started = true
                clearTimeout(frameTimer)
                frameTimer = undefined
                resolve()
              })
              .with({ type: "playing" }, (message) => {
                playing = message.playing
                lookDelay = LOOK_AGAIN_MS
                if (playing) clearTimeout(lookTimer)
                else lookWhileQuiet()
              })
              .with({ type: "failed" }, ({ reason }) => fail(reason))
              .exhaustive()
          })
          // Only the other side's doing: `disconnect` does not call this.
          opened.onDisconnect.addListener(() => {
            if (port !== opened) return
            port = null
            awaitFrame()
            // Not at once: a frame that can't be read would be tried without end.
            lookIn(RECONNECT_MS)
          })
        }

        if (stopped) resolve()
        else listenTo(firstFrameId)
      }),
    stop,
  }
}
