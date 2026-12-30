import type {
  LiveCaptionsEndReason,
  LiveCaptionsLanguage,
  LiveCaptionsStart,
  LiveCaptionsStartError,
  LiveCaptionsStartResponse,
  LiveCaptionsState,
} from "@/utils/live-captions/protocol"

/** How this browser gets a tab's audio, and where the session that reads it lives. */
export interface LiveCaptionsBackend {
  /** Finds the tab's audio without touching a session that runs elsewhere. */
  prepare: (tabId: number) => Promise<PreparedCapture>
  stop: (reason: LiveCaptionsEndReason) => Promise<void>
  setLanguage: (language: LiveCaptionsLanguage) => Promise<void>
  state: () => Promise<LiveCaptionsState | null>
}

export type PreparedCapture =
  | { ok: true; start: (options: LiveCaptionsStart) => Promise<LiveCaptionsStartResponse> }
  | { ok: false; error: LiveCaptionsStartError }
