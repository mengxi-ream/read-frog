import type { SubtitlesProvidersAdapter } from "../../adapter/subtitles-providers-adapter"
import { COURSERA_SETTINGS_BUTTON_SELECTOR } from "@/utils/constants/subtitles"
import { removeReactShadowHost } from "@/utils/react-shadow-host/create-shadow-host"
import { renderSubtitlesTranslateButton } from "../../renderer/render-translate-button"

let mountedButton: HTMLElement | null = null

/** Puts the button before the settings button, which holds Coursera's subtitles menu. */
export function mountCourseraTranslateButton(adapter: SubtitlesProvidersAdapter): void {
  const settingsControl = document.querySelector(COURSERA_SETTINGS_BUTTON_SELECTOR)?.parentElement
  if (!settingsControl || mountedButton?.nextElementSibling === settingsControl) {
    return
  }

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
