/** What the live transcription socket takes: 16 kHz mono PCM16 in 100 ms chunks. */
export const LIVE_AUDIO = { sampleRate: 16_000, bytesPerSample: 2, chunkMs: 100 } as const

/** Languages the popup offers. The server takes one Azure locale and detects nothing. */
export const LIVE_CAPTIONS_LOCALES = [
  "en-US",
  "ja-JP",
  "zh-CN",
  "ko-KR",
  "es-ES",
  "fr-FR",
  "de-DE",
] as const
export type LiveCaptionsLocale = (typeof LIVE_CAPTIONS_LOCALES)[number]

/**
 * How the overlay turns the recognizer stream into lines. `twoLayer` translates
 * the forming tail as a tentative line; `commitThenTranslate` translates only
 * whole sentences once they commit; `azureBuiltin` shows the recognizer's own
 * streaming translation untouched, for comparison. Dev-only replay can pick any
 * of them to compare side by side.
 */
export type LiveCaptionsMode = "twoLayer" | "commitThenTranslate" | "azureBuiltin"

export interface LiveCaptionsStartRequest {
  tabId: number
  locale: LiveCaptionsLocale
  /** False holds the capture and the socket open and sends no audio to the recognizer. */
  transcribe: boolean
}

export type LiveCaptionsStartResponse = { ok: true } | { ok: false; error: string }

/** What the capture tells the tab it listens to. */
export type LiveCaptionsEvent =
  | { kind: "listening" }
  // `translation` rides along only when the recognizer itself translates (Azure
  // built-in); the in-house pipelines ignore it and translate the text locally.
  | { kind: "partial" | "final"; text: string; translation?: string }
  | { kind: "ended"; reason: string }

export interface LagSummary {
  count: number
  p50: number | null
  p90: number | null
}

/** One capture's measurements; a lag is how far a transcript trails the end of its audio. */
export interface LiveCaptionsStats {
  tabId: number
  capturedMs: number
  wallMs: number
  /** Loudest sample since the last read, in dBFS; null for digital silence. */
  peakDbfs: number | null
  /** Audio the server says it has received, from its last report. */
  serverReceivedMs: number | null
  socketState: number
  trackState: MediaStreamTrackState
  trackMuted: boolean
  partialLag: LagSummary
  finalLag: LagSummary
}
