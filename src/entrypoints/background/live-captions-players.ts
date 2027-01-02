import type { LiveCaptionsBackend } from "./live-captions-backend"
import type { LiveCaptionsEvent } from "@/utils/live-captions/protocol"
import { createLiveCaptionsHost } from "@/utils/live-captions/session-host"
import { createPlayerAudioSource, findPlayerFrame } from "./player-audio-source"

/** Firefox: the page's players, read in their own frame; the session lives in the background page. */
export function createPlayersBackend(
  onEvent: (tabId: number, event: LiveCaptionsEvent) => void,
): LiveCaptionsBackend {
  const host = createLiveCaptionsHost(onEvent)
  return {
    async prepare(tabId) {
      const found = await findPlayerFrame(tabId)
      if (!found) return { ok: false, error: "no_player" }
      return {
        ok: true,
        start: (options) =>
          host.start({ ...options, tabId }, createPlayerAudioSource(tabId, found.frameId)),
      }
    },
    warm: async (start) => host.warm(start),
    stop: async (reason) => host.stop(reason),
    muteMicrophone: async (isMuted) => host.muteMicrophone(isMuted),
    state: async () => host.state(),
  }
}
