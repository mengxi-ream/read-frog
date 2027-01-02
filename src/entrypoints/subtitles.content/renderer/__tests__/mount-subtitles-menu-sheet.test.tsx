// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { SubtitlesProvidersAdapter } from "../../adapter/subtitles-providers-adapter"
import { act, renderHook } from "@testing-library/react"
import { Provider } from "jotai"
import { afterEach, expect, it, vi } from "vitest"
import { SUBTITLES_MENU_SHEET_HOST_ID } from "@/utils/constants/subtitles"
import { useCornerToastLayer } from "@/utils/content-runtime/corner-toasts"
import { subtitlesSettingsPanelOpenAtom, subtitlesStore } from "../../atoms"
import { mountSubtitlesMenuSheet } from "../mount-subtitles-menu-sheet"

vi.mock("../../ui/subtitles-settings-panel", () => ({ SubtitlesSettingsPanel: () => null }))
vi.mock("../../ui/subtitles-ui-context", () => ({
  SubtitlesProviders: ({ children }: { children: ReactNode }) => (
    <Provider store={subtitlesStore}>{children}</Provider>
  ),
}))

let unmount = () => {}

function setFullscreen(element: Element | null) {
  Object.defineProperty(document, "fullscreenElement", { configurable: true, value: element })
  document.dispatchEvent(new Event("fullscreenchange"))
}

afterEach(() => {
  act(() => unmount())
  subtitlesStore.set(subtitlesSettingsPanelOpenAtom, false)
  Reflect.deleteProperty(document, "fullscreenElement")
  document.body.innerHTML = ""
})

it("opens over a floating button that loaded after it", () => {
  unmount = mountSubtitlesMenuSheet({} as SubtitlesProvidersAdapter)
  const floatingButton = document.createElement("div")
  document.body.append(floatingButton)

  subtitlesStore.set(subtitlesSettingsPanelOpenAtom, true)

  expect(document.body.lastElementChild?.id).toBe(SUBTITLES_MENU_SHEET_HOST_ID)
})

it("takes the corner toasts while it is open, and in full screen with the menu closed", () => {
  const { result } = renderHook(() => useCornerToastLayer())
  const toastsHost = () => (result.current?.getRootNode() as ShadowRoot | undefined)?.host.id
  act(() => {
    unmount = mountSubtitlesMenuSheet({} as SubtitlesProvidersAdapter)
  })
  expect(toastsHost()).toBeUndefined()

  act(() => subtitlesStore.set(subtitlesSettingsPanelOpenAtom, true))
  expect(toastsHost()).toBe(SUBTITLES_MENU_SHEET_HOST_ID)

  act(() => subtitlesStore.set(subtitlesSettingsPanelOpenAtom, false))
  expect(toastsHost()).toBeUndefined()

  const player = document.createElement("div")
  document.body.append(player)
  act(() => setFullscreen(player))
  expect(toastsHost()).toBe(SUBTITLES_MENU_SHEET_HOST_ID)
})
