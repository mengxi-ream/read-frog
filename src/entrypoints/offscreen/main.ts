import { PAGE_MAX_CHARS } from "@/utils/chat/read-page"
import { htmlToReadablePage } from "@/utils/html-to-markdown"
import { setupExtensionPageLogging } from "@/utils/logging/setup"
import { onMessage } from "@/utils/message"
import { DOMAudioPlaybackController } from "@/utils/tts-playback/dom-audio-controller"
import { setupLiveCaptionsCapture } from "./live-captions"

setupExtensionPageLogging("offscreen")

const playbackController = new DOMAudioPlaybackController(
  "Failed to play audio in offscreen document",
)

onMessage("ttsOffscreenPlay", async (message) => {
  return playbackController.play(message.data)
})

onMessage("ttsOffscreenStop", async (message) => {
  playbackController.stop(message.data)
  return { ok: true as const }
})

setupLiveCaptionsCapture()

onMessage("chatParseHtml", async ({ data }) => {
  return await htmlToReadablePage(data.html, data.url, PAGE_MAX_CHARS)
})
