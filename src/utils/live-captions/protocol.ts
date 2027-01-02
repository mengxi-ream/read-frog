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
 * What a binary frame holds, in its first byte, on a connection with `microphone` in its address.
 * Where it holds both, the microphone's audio, heard at the same time, comes after the tab's.
 */
const FRAME_HOLDS = { tab: 1, microphone: 2, both: 3 } as const

export function encodeAudioFrame(tab: ArrayBuffer | null, microphone: ArrayBuffer | null) {
  const tabBytes = tab?.byteLength ?? 0
  const frame = new Uint8Array(1 + tabBytes + (microphone?.byteLength ?? 0))
  frame[0] = tab && microphone ? FRAME_HOLDS.both : tab ? FRAME_HOLDS.tab : FRAME_HOLDS.microphone
  if (tab) frame.set(new Uint8Array(tab), 1)
  if (microphone) frame.set(new Uint8Array(microphone), 1 + tabBytes)
  return frame.buffer
}

/**
 * Who a word or a sentence is from: the reader's own microphone, or, left out, the tab. Each has
 * a sentence in progress of its own.
 */
export type LiveCaptionsSource = "microphone"

/** What the server tells apart by ear, as plain codes: nobody picks the language spoken. */
export const LIVE_CAPTIONS_LANGUAGES = ["en", "ja", "zh"] as const
export type LiveCaptionsLanguage = (typeof LIVE_CAPTIONS_LANGUAGES)[number]

/** A stretch of a transcript by who says it. Speakers are numbers from "1" up, not names. */
export interface SpeakerTurn {
  speaker: string
  text: string
}

/** One recognizer result, whichever recognizer the server uses. */
export interface TranscriptMessage {
  /** A partial is rewritten by what follows it; a final never changes. */
  type: "partial" | "final"
  text: string
  /** Position in the audio sent on this connection, which leaves out what was silent. */
  offsetMs: number
  durationMs: number
  /** What this is spoken in. Left out until the server is sure. */
  language?: LiveCaptionsLanguage
  /** `text` again, by speaker. Left out where the server does not tell them apart. */
  turns?: SpeakerTurn[]
  source?: LiveCaptionsSource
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
  /**
   * `translates`: `translation` follows the transcript, in the language asked for. `microphone`:
   * frames begin with what they hold. A server that leaves it out takes the tab's audio alone.
   */
  | { type: "ready"; remainingSec: number; translates?: true; microphone?: true }
  | TranscriptMessage
  /** What the translation goes on with, with its spaces. Never taken back. */
  | { type: "translation"; text: string; speaker?: string; source?: LiveCaptionsSource }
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
  /** The values of the site's session cookies: a WebSocket from an extension carries no Lax cookie. */
  sessionTokens: string[]
  /** The language to ask the server for, as a plain code. Left out where it has none for it. */
  translateTo?: string
  /** Listens to the reader too. Only with `translateTo`: other captions have no place for it. */
  microphone?: true
}

/** `unavailable`: asked for, but the browser gives none, or the server does not translate. */
export type LiveCaptionsMicrophone = "on" | "muted" | "unavailable"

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
  /** Not sent where the server is ready before the audio is. */
  | { kind: "connecting" }
  /**
   * `resumed`: the same run of captions goes on after `reconnecting`. `translates`: the server
   * sends `translation`, so the page has nothing to translate.
   */
  | { kind: "listening"; resumed: boolean; translates?: true }
  | { kind: "reconnecting" }
  | {
      kind: "partial" | "final"
      text: string
      language?: LiveCaptionsLanguage
      turns?: SpeakerTurn[]
      source?: LiveCaptionsSource
    }
  | { kind: "translation"; text: string; speaker?: string; source?: LiveCaptionsSource }
  /** Follows every `listening` of a session that was to hear it, and every change. */
  | { kind: "microphone"; state: LiveCaptionsMicrophone }
  | { kind: "ended"; reason: LiveCaptionsEndReason }

export interface LiveCaptionsState {
  tabId: number
  /** `stopping`: no audio is taken any more, and the last sentence is being finished. */
  phase: "connecting" | "listening" | "reconnecting" | "stopping"
  /** Nothing is sent because the tab is silent. Not said until a new run had time to hear it. */
  silent: boolean
  /** Left out where it was not asked for. */
  microphone?: LiveCaptionsMicrophone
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
