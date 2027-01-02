import type { SubtitlesProvidersAdapter } from "../../adapter/subtitles-providers-adapter"
import { TRANSLATE_BUTTON_CONTAINER_ID } from "@/utils/constants/subtitles"
import { removeReactShadowHost } from "@/utils/react-shadow-host/create-shadow-host"
import { isolatePlayerEvents } from "../../renderer/isolate-player-events"
import { renderSubtitlesTranslateButton } from "../../renderer/render-translate-button"
import { watchDomChanges } from "../../watch-dom-changes"

const BUTTONS_ROW = ".player-controls-top"
/** Where the row also has a label at its left, as for a paid promotion, it has the buttons in here. */
const BUTTONS_BESIDE_LABEL = ".player-controls-top-right"
const BUTTONS_ROW_HEIGHT = 48

/**
 * Keeps the button first in the player's row of buttons. The phone site has no row until the video
 * plays, and draws another one as playback starts, after an ad and for the next video.
 */
export function keepPhoneTranslateButton(adapter: SubtitlesProvidersAdapter): () => void {
  let button: HTMLElement | null = null

  const place = () => {
    const row = document.querySelector(BUTTONS_ROW)
    if (!row) return
    const buttons = row.querySelector(BUTTONS_BESIDE_LABEL) ?? row
    button ??= createButton(adapter)
    if (button.parentElement !== buttons) buttons.prepend(button)
  }

  place()
  const stopWatching = watchDomChanges(place)
  return () => {
    stopWatching()
    if (button) removeReactShadowHost(button)
  }
}

function createButton(adapter: SubtitlesProvidersAdapter): HTMLElement {
  // Left by a dead instance of this script; it would be taken for the button to use.
  const staleButton = document.getElementById(TRANSLATE_BUTTON_CONTAINER_ID)
  if (staleButton) removeReactShadowHost(staleButton)

  const button = renderSubtitlesTranslateButton({ adapter, height: BUTTONS_ROW_HEIGHT })
  // The player hides its buttons with `visibility`, which the host's `all: initial` stops here.
  button.style.visibility = "inherit"
  isolatePlayerEvents(button)
  // The row is in the layer that takes the taps: a finger held on it doubles the video's speed.
  for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
    button.addEventListener(type, (event) => event.stopPropagation(), { passive: true })
  }
  return button
}
