import type { AudioSourceFailure } from "./protocol"

/** Between the background and the frame whose players it listens to; closing it ends the capture. */
export const PLAYER_PORT_NAME = "live-captions-player"
/** The script that reads a frame's players, put into the tab when captions start there. */
export const PLAYER_CAPTURE_SCRIPT = "/player-capture.js"

/** What a frame has to listen to. Later ones are better. */
export const PLAYER_READINESS = ["paused", "muted", "audible"] as const
export interface PlayerFrameReport {
  readiness: (typeof PLAYER_READINESS)[number]
  /** Of the frame's largest player, in CSS pixels. */
  area: number
}

export type PlayerPortMessage =
  | { type: "started" }
  /** One `LIVE_AUDIO` chunk. */
  | { type: "chunk"; pcm: ArrayBuffer }
  /** Whether anything plays here: when nothing does, another frame may have taken over. */
  | { type: "playing"; playing: boolean }
  | { type: "failed"; reason: AudioSourceFailure }
