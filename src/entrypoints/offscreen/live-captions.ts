import { onLiveCaptionsMessage, sendLiveCaptionsMessage } from "@/utils/live-captions/messages"
import { createLiveCaptionsHost } from "@/utils/live-captions/session-host"
import { createTabAudioSource } from "./tab-audio-source"

export function setupLiveCaptionsCapture() {
  const host = createLiveCaptionsHost((tabId, event) => {
    void sendLiveCaptionsMessage("liveCaptionsRelay", { tabId, event }).catch(() => {})
  })

  onLiveCaptionsMessage("liveCaptionsOffscreenStart", ({ data: { streamId, ...capture } }) =>
    host.start(capture, createTabAudioSource(streamId, capture.microphone)),
  )
  onLiveCaptionsMessage("liveCaptionsOffscreenWarm", ({ data }) => host.warm(data))
  onLiveCaptionsMessage("liveCaptionsOffscreenStop", ({ data }) => host.stop(data.reason))
  onLiveCaptionsMessage("liveCaptionsOffscreenMuteMicrophone", ({ data }) =>
    host.muteMicrophone(data.isMuted),
  )
  onLiveCaptionsMessage("liveCaptionsOffscreenState", () => host.state())
}
