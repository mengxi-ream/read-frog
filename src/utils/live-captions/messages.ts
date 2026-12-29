import type {
  LiveCaptionsCapture,
  LiveCaptionsEndReason,
  LiveCaptionsEvent,
  LiveCaptionsLanguage,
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
  /** Asked before a start. A page that can't show captions doesn't answer. */
  liveCaptionsCanShow: () => true
  liveCaptionsEvent: (data: LiveCaptionsEvent) => void
  liveCaptionsNotice: (data: { notice: LiveCaptionsNotice }) => void
  /** A page that has just loaded asks for what its tab was to be told meanwhile. */
  liveCaptionsTakeNotice: () => LiveCaptionsNotice | null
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
