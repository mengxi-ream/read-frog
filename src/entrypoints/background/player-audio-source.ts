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

/** How often to look for a player elsewhere in the tab while the one listened to is quiet. */
export const LOOK_AGAIN_MS = 2_000
/** How long a frame that is gone, as an embed that reloads, may take to be replaced. */
export const LOST_FRAME_TIMEOUT_MS = 10_000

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
  let settleStart = () => {}

  const stop = () => {
    stopped = true
    clearTimeout(lookTimer)
    port?.disconnect()
    port = null
    settleStart()
  }

  return {
    start: ({ onChunk, onEnded }) =>
      new Promise<void>((resolve, reject) => {
        settleStart = resolve
        let started = false
        let lostAt: number | null = null

        const fail = (reason: Parameters<typeof onEnded>[0]) => {
          if (stopped) return
          if (!started && reason !== "audio_ended") reject(new AudioSourceError(reason))
          stop()
          if (started) onEnded(reason)
        }

        const lookLater = () => {
          clearTimeout(lookTimer)
          lookTimer = setTimeout(() => void lookAgain(), LOOK_AGAIN_MS)
        }

        async function lookAgain() {
          const from = port
          const found = await findPlayerFrame(tabId).catch(() => null)
          // Stopped, or it plays again, or the frame went while this looked.
          if (stopped || port !== from) return
          if (found && (!from || (found.readiness === "audible" && found.frameId !== frameId))) {
            listenTo(found.frameId)
          } else if (lostAt !== null && Date.now() - lostAt >= LOST_FRAME_TIMEOUT_MS) {
            fail("audio_ended")
          } else {
            lookLater()
          }
        }

        function listenTo(nextFrameId: number) {
          clearTimeout(lookTimer)
          port?.disconnect()
          frameId = nextFrameId
          const opened = browser.tabs.connect(tabId, { name: PLAYER_PORT_NAME, frameId })
          port = opened
          opened.onMessage.addListener((message: PlayerPortMessage) => {
            if (port !== opened) return
            match(message)
              .with({ type: "chunk" }, ({ pcm }) => onChunk(pcm))
              .with({ type: "started" }, () => {
                started = true
                lostAt = null
                resolve()
              })
              .with({ type: "playing" }, ({ playing }) => {
                if (playing) clearTimeout(lookTimer)
                else lookLater()
              })
              .with({ type: "failed" }, ({ reason }) => fail(reason))
              .exhaustive()
          })
          // Only the other side's doing: `disconnect` does not call this.
          opened.onDisconnect.addListener(() => {
            if (port !== opened) return
            port = null
            lostAt ??= Date.now()
            void lookAgain()
          })
        }

        if (stopped) resolve()
        else listenTo(firstFrameId)
      }),
    stop,
  }
}
