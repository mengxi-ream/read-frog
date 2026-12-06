import type { EdgeTTSErrorPayload, EdgeTTSSynthesizeWireSuccess } from "@/types/edge-tts"
import type { EdgeTTSRequestParams } from "@/utils/server/edge-tts/types"

export interface TTSSynthesizeRequest extends EdgeTTSRequestParams {
  /** The `tts.useReadFrogVoice` setting; the background checks the plan. */
  useReadFrogVoice: boolean
}

export const READ_FROG_SPEECH_ERROR_CODES = [
  "READ_FROG_SPEECH_DAILY_LIMIT_REACHED",
  "READ_FROG_SPEECH_FAILED",
] as const

export type ReadFrogSpeechErrorCode = (typeof READ_FROG_SPEECH_ERROR_CODES)[number]

export interface ReadFrogSpeechErrorPayload {
  code: ReadFrogSpeechErrorCode
  message: string
}

export interface TTSSynthesizeFailure {
  ok: false
  error: EdgeTTSErrorPayload | ReadFrogSpeechErrorPayload
  /** Edge TTS failed for a Pro or Ultra account that reads with it: offer the Read Frog voice. */
  canSwitchToReadFrogVoice?: boolean
}

export interface TTSSynthesizeSuccess {
  ok: true
  audio: ArrayBuffer
  contentType: string
}

export type TTSSynthesizeResponse = TTSSynthesizeSuccess | TTSSynthesizeFailure

export type TTSSynthesizeWireResponse = EdgeTTSSynthesizeWireSuccess | TTSSynthesizeFailure
