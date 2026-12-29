import type { PlayerFrameReport, PlayerPortMessage } from "@/utils/live-captions/player-port"
import { browser, defineUnlistedScript } from "#imports"
import { PLAYER_PORT_NAME } from "@/utils/live-captions/player-port"
import { createLogger } from "@/utils/logging/logger"
import { setupContentScriptLogging } from "@/utils/logging/setup"
import { capturePlayers } from "./capture"
import { findPlayers, reportPlayers } from "./players"

const log = createLogger("player-capture")

declare global {
  interface Window {
    __READ_FROG_PLAYER_CAPTURE__?: true
  }
}

function serveCaptures() {
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== PLAYER_PORT_NAME) return
    let open = true
    const send = (message: PlayerPortMessage) => {
      if (open) port.postMessage(message)
    }
    const capture = capturePlayers({
      onChunk: (pcm) => send({ type: "chunk", pcm }),
      onPlaying: (playing) => send({ type: "playing", playing }),
      onFailed: (reason) => send({ type: "failed", reason }),
    })
    port.onDisconnect.addListener(() => {
      open = false
      void capture.then((stop) => stop()).catch(() => {})
    })
    capture.then(
      () => send({ type: "started" }),
      (error: unknown) => {
        log.warn("could not read the players", { error })
        port.disconnect()
      },
    )
  })
}

/**
 * Firefox has no way to capture a tab, so live captions read the sound of the page's players
 * from their own frame. The background puts this into every frame of a tab when captions start
 * there, takes the frame with the best report, and connects to it.
 */
export default defineUnlistedScript({
  include: ["firefox"],
  main(): PlayerFrameReport | null {
    if (!window.__READ_FROG_PLAYER_CAPTURE__) {
      window.__READ_FROG_PLAYER_CAPTURE__ = true
      setupContentScriptLogging()
      serveCaptures()
    }
    return reportPlayers(findPlayers())
  },
})
