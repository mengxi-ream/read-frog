import { bytesToBase64 } from "@/utils/base64"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import {
  getEdgeTTSHealthStatus,
  listEdgeTTSVoices,
  synthesizeEdgeTTS,
} from "@/utils/server/edge-tts"

const log = createLogger("background/edge-tts")

export function setupEdgeTTSMessageHandlers() {
  onMessage("edgeTtsSynthesize", async (message) => {
    const response = await synthesizeEdgeTTS(message.data)
    if (!response.ok) {
      log.warn("[EdgeTTS] synthesize failed", { error: response.error })
      return response
    }

    return {
      ok: true as const,
      audioBase64: bytesToBase64(new Uint8Array(response.audio)),
      contentType: response.contentType,
    }
  })

  onMessage("edgeTtsListVoices", async () => {
    return listEdgeTTSVoices()
  })

  onMessage("edgeTtsHealthCheck", async () => {
    return getEdgeTTSHealthStatus()
  })
}
