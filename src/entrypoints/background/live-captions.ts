import type { Browser } from "#imports"
import { browser } from "#imports"
import { onMessage, sendMessage } from "@/utils/message"

const OFFSCREEN_DOCUMENT_PATH = "/offscreen.html" as const
// USER_MEDIA keeps the document for as long as a capture runs. AUDIO_PLAYBACK is
// what speech opens it for, and alone Chrome closes it after 30 s of silence.
const OFFSCREEN_REASONS: `${Browser.offscreen.Reason}`[] = ["USER_MEDIA", "AUDIO_PLAYBACK"]
const OFFSCREEN_JUSTIFICATION =
  "Capture the tab's audio for live captions, and keep it audible while it is captured."

/**
 * The extension has one offscreen document, and its reasons are fixed when it
 * opens. One that speech opened is replaced, unless a capture is running in it.
 */
async function ensureCaptureDocument() {
  const running = await sendMessage("liveCaptionsOffscreenStats").catch(() => [])
  if (running.length > 0) return
  await browser.offscreen.closeDocument().catch(() => {})
  await browser.offscreen.createDocument({
    url: OFFSCREEN_DOCUMENT_PATH,
    reasons: OFFSCREEN_REASONS,
    justification: OFFSCREEN_JUSTIFICATION,
  })
}

function stopCapture(tabId: number) {
  return sendMessage("liveCaptionsOffscreenStop", { tabId }).catch(() => {})
}

export function setupLiveCaptionsMessageHandlers() {
  onMessage("liveCaptionsStart", async ({ data }) => {
    try {
      // Chrome hands out no second stream for a tab it is already capturing.
      await stopCapture(data.tabId)
      // Granted only for a tab the reader invoked the extension on, as activeTab is.
      const streamId = await browser.tabCapture.getMediaStreamId({ targetTabId: data.tabId })
      await ensureCaptureDocument()
      return await sendMessage("liveCaptionsOffscreenStart", { ...data, streamId })
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) }
    }
  })

  onMessage("liveCaptionsStop", ({ data }) => {
    void stopCapture(data.tabId)
  })

  onMessage("liveCaptionsStats", () => sendMessage("liveCaptionsOffscreenStats").catch(() => []))

  onMessage("liveCaptionsRelay", ({ data: { tabId, event } }) => {
    void sendMessage("liveCaptionsEvent", event, tabId).catch(() => {})
  })
}
