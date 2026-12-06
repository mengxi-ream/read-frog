import { bytesToBase64 } from "@/utils/base64"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import { getEdgeTTSHealthStatus, listEdgeTTSVoices } from "@/utils/server/edge-tts"
import { synthesizeReadAloud } from "./tts-synthesize"

const log = createLogger("background/edge-tts")

export function setupEdgeTTSMessageHandlers() {
  onMessage("ttsSynthesize", async (message) => {
    const response = await synthesizeReadAloud(message.data)
    if (!response.ok) {
      log.warn("[TTS] synthesize failed", { error: response.error })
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
