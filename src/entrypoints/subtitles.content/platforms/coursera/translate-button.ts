import type { SubtitlesProvidersAdapter } from "../../adapter/subtitles-providers-adapter"
import { COURSERA_SETTINGS_BUTTON_SELECTOR } from "@/utils/constants/subtitles"
import { removeReactShadowHost } from "@/utils/react-shadow-host/create-shadow-host"
import { markActiveCourseraPlayer } from "@/utils/subtitles/video-id"
import { renderSubtitlesTranslateButton } from "../../renderer/render-translate-button"

let mountedButton: HTMLElement | null = null

/** Puts the button before the active player's settings button, which holds its subtitles menu. */
export function mountCourseraTranslateButton(adapter: SubtitlesProvidersAdapter): void {
  const player = markActiveCourseraPlayer()
  const settingsControl = player?.querySelector(COURSERA_SETTINGS_BUTTON_SELECTOR)?.parentElement
  if (!settingsControl) {
    // Subtitles moved to a player whose controls are not there yet; a button left in the old
    // player would toggle them from there.
    if (mountedButton && !player?.contains(mountedButton)) removeCourseraTranslateButton()
    return
  }
  if (mountedButton?.nextElementSibling === settingsControl) return

  removeCourseraTranslateButton()
  mountedButton = renderSubtitlesTranslateButton({ adapter })
  settingsControl.before(mountedButton)
}

export function removeCourseraTranslateButton(): void {
  if (mountedButton) {
    removeReactShadowHost(mountedButton)
    mountedButton = null
  }
}
