// @vitest-environment jsdom
import type { SubtitlesProvidersAdapter } from "../../adapter/subtitles-providers-adapter"
import { afterEach, expect, it, vi } from "vitest"
import { SUBTITLES_MENU_SHEET_HOST_ID } from "@/utils/constants/subtitles"
import { subtitlesSettingsPanelOpenAtom, subtitlesStore } from "../../atoms"
import { mountSubtitlesMenuSheet } from "../mount-subtitles-menu-sheet"

vi.mock("../../ui/subtitles-settings-panel", () => ({ SubtitlesSettingsPanel: () => null }))
vi.mock("../../ui/subtitles-ui-context", () => ({ SubtitlesProviders: () => null }))

let unmount = () => {}

afterEach(() => {
  unmount()
  subtitlesStore.set(subtitlesSettingsPanelOpenAtom, false)
  document.body.innerHTML = ""
})

it("opens over a floating button that loaded after it", () => {
  unmount = mountSubtitlesMenuSheet({} as SubtitlesProvidersAdapter)
  const floatingButton = document.createElement("div")
  document.body.append(floatingButton)

  subtitlesStore.set(subtitlesSettingsPanelOpenAtom, true)

  expect(document.body.lastElementChild?.id).toBe(SUBTITLES_MENU_SHEET_HOST_ID)
})
