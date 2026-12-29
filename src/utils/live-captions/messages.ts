import type {
  LiveCaptionsCapture,
  LiveCaptionsEndReason,
  LiveCaptionsEvent,
  LiveCaptionsLanguage,
  LiveCaptionsMode,
  LiveCaptionsNotice,
  LiveCaptionsStartResponse,
  LiveCaptionsState,
} from "@/utils/live-captions/protocol"
import { defineExtensionMessaging } from "@webext-core/messaging"

interface LiveCaptionsProtocolMap {
  // live captions: the popup starts and stops a tab's capture
  liveCaptionsStart: (data: { tabId: number }) => LiveCaptionsStartResponse
  liveCaptionsStop: () => void
  /** The one session there is, whichever tab it captions. */
  liveCaptionsState: () => LiveCaptionsState | null
  // the offscreen document reports through the background, which alone can reach a tab
  liveCaptionsRelay: (data: { tabId: number; event: LiveCaptionsEvent }) => void
  // to the top page of the tab being captured
  liveCaptionsEvent: (data: LiveCaptionsEvent) => void
  liveCaptionsNotice: (data: { notice: LiveCaptionsNotice }) => void
  /** A page that has just loaded asks for what its tab was to be told meanwhile. */
  liveCaptionsTakeNotice: () => LiveCaptionsNotice | null
  // dev only: replays a saved recognizer stream into the overlay, without capture.
  // `variant` picks a two-layer behaviour to compare: throttled tentative (default),
  // the pre-throttle immediate retranslate, or wait-for-sentence (no tentative).
  liveCaptionsSimulate: (data: {
    mode: LiveCaptionsMode
    variant?: "throttled" | "noThrottle" | "waitSentence"
    // Which saved stream to replay: the Azure-translated sample (default), or the
    // punctuated TrueText / unpunctuated control captures used for segmentation tests.
    fixture?: "sample" | "truetext" | "nopunct"
  }) => void
  // offscreen internal
  liveCaptionsOffscreenStart: (
    data: LiveCaptionsCapture & { streamId: string },
  ) => LiveCaptionsStartResponse
  liveCaptionsOffscreenStop: (data: { reason: LiveCaptionsEndReason }) => void
  liveCaptionsOffscreenLanguage: (data: { language: LiveCaptionsLanguage }) => void
  liveCaptionsOffscreenState: () => LiveCaptionsState | null
}

// Apart from utils/message: with these added to its map, `sendMessage` there is a union
// TypeScript refuses to build (TS2590).
export const { sendMessage: sendLiveCaptionsMessage, onMessage: onLiveCaptionsMessage } =
  defineExtensionMessaging<LiveCaptionsProtocolMap>()
