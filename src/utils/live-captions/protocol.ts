/** What the live transcription socket takes: 16 kHz mono PCM16 (little-endian) in 100 ms chunks. */
export const LIVE_AUDIO = { sampleRate: 16_000, bytesPerSample: 2, chunkMs: 100 } as const

/** `public/live-captions/pcm-worklet.js`, which turns what it hears into those chunks. */
export const PCM_WORKLET = {
  path: "/live-captions/pcm-worklet.js",
  name: "pcm-capture",
  options: {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: "explicit",
    channelInterpretation: "speakers",
  },
} as const

/**
 * Languages the popup offers, as plain codes: the server maps them to its recognizer's own, so
 * changing the recognizer needs no extension release. It detects nothing.
 */
export const LIVE_CAPTIONS_LANGUAGES = ["en", "ja", "zh"] as const
export type LiveCaptionsLanguage = (typeof LIVE_CAPTIONS_LANGUAGES)[number]

/** One recognizer result, whichever recognizer the server uses. */
export interface TranscriptMessage {
  /** A partial is rewritten by what follows it; a final never changes. */
  type: "partial" | "final"
  text: string
  /** Position in the audio sent on this connection, which leaves out what was silent. */
  offsetMs: number
  durationMs: number
}

/** Why the server ended a session. */
export type ServerEndReason =
  | "stopped"
  | "quota_exhausted"
  | "signed_out"
  | "membership_required"
  | "payment_required"
  | "idle"
  | "server_shutdown"
  | "recognition_failed"
  | "server_error"

/** What the server sends, as JSON text frames. `ended` is the last one. */
export type ServerMessage =
  | { type: "ready"; remainingSec: number }
  | TranscriptMessage
  | { type: "usage"; audioMs: number; remainingSec: number }
  | { type: "ended"; reason: ServerEndReason; remainingSec: number | null }

/** The first frame of every connection: who is signed in. */
export const authFrame = (sessionTokens: readonly string[]) =>
  JSON.stringify({ type: "auth", tokens: sessionTokens })

/** Finish the last sentence, then end. */
export const STOP_FRAME = JSON.stringify({ type: "stop" })

export type LiveCaptionsEndReason =
  | ServerEndReason
  /** Started on another tab: only one runs at a time. */
  | "replaced"
  /** The tab reloaded or went to another page. */
  | "navigated"
  /** The browser ended the capture, as when the tab closes. */
  | "audio_ended"
  | "connection_lost"
  /** The page does not take captions, so nobody would see them. */
  | "page_unreachable"
  | AudioSourceFailure

/** Why a source has no audio to give. */
export type AudioSourceFailure =
  /** The page has no player, where the source reads one. */
  | "no_player"
  /** The player's content is protected (DRM). */
  | "protected"
  /** It plays, but only silence comes out, as from another site's media without CORS. */
  | "silent_source"

export interface LiveCaptionsStart {
  language: LiveCaptionsLanguage
  /** The values of the site's session cookies: a WebSocket from an extension carries no Lax cookie. */
  sessionTokens: string[]
}

export interface LiveCaptionsCapture extends LiveCaptionsStart {
  tabId: number
}

/**
 * `not_granted`: the browser lets a tab be captured only after the reader invokes Read Frog there.
 * From the popup, where they have, a refusal is `failed`.
 */
export type LiveCaptionsStartError =
  | "not_granted"
  | "page_unreachable"
  | "failed"
  | AudioSourceFailure
export type LiveCaptionsStartResponse = { ok: true } | { ok: false; error: LiveCaptionsStartError }

/** What the capture tells the tab it listens to. */
export type LiveCaptionsEvent =
  /** Sent again when the language changes while captions run. */
  | { kind: "listening"; language: LiveCaptionsLanguage }
  | { kind: "partial" | "final"; text: string }
  | { kind: "ended"; reason: LiveCaptionsEndReason }

export interface LiveCaptionsState {
  tabId: number
  language: LiveCaptionsLanguage
  /** `stopping`: no audio is taken any more, and the last sentence is being finished. */
  phase: "connecting" | "listening" | "reconnecting" | "stopping"
  /** Nothing is sent because the tab is silent. */
  silent: boolean
  /** Null until the server has said. */
  remainingSec: number | null
}

/** Something to tell the reader in the page, wherever the captions themselves show. */
export type LiveCaptionsNotice = LiveCaptionsEndReason | LiveCaptionsStartError

export interface LagSummary {
  count: number
  p50: number | null
  p90: number | null
}
