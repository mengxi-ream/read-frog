import type { LiveCaptionsBackend } from "./live-captions-backend"
import { browser } from "#imports"
import { sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { createLogger } from "@/utils/logging/logger"
import { ensureOffscreenDocument } from "./offscreen-document"

const log = createLogger("background/live-captions-offscreen")

/** Chromium: the whole tab's sound, read in the offscreen document. */
export function createOffscreenBackend(): LiveCaptionsBackend {
  return {
    async prepare(tabId) {
      let streamId: string
      try {
        streamId = await browser.tabCapture.getMediaStreamId({ targetTabId: tabId })
      } catch (error) {
        log.warn("tab capture refused", { error })
        return { ok: false, error: "not_granted" }
      }
      return {
        ok: true,
        async start(options) {
          await ensureOffscreenDocument()
          return sendLiveCaptionsMessage("liveCaptionsOffscreenStart", {
            ...options,
            tabId,
            streamId,
          })
        },
      }
    },
    async warm(start) {
      await ensureOffscreenDocument()
      await sendLiveCaptionsMessage("liveCaptionsOffscreenWarm", start)
    },
    // No offscreen document, no session.
    stop: (reason) =>
      sendLiveCaptionsMessage("liveCaptionsOffscreenStop", { reason }).catch(() => {}),
    muteMicrophone: (isMuted) =>
      sendLiveCaptionsMessage("liveCaptionsOffscreenMuteMicrophone", { isMuted }).catch(() => {}),
    state: () => sendLiveCaptionsMessage("liveCaptionsOffscreenState").catch(() => null),
  }
}
