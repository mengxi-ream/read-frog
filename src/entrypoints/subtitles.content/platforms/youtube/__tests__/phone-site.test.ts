// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://m.youtube.com/"}
import { expect, it } from "vitest"
import { getYoutubeConfig } from "../config"
import { resolveYoutubeMode } from "../mode"

it.each([
  ["/watch?v=dQw4w9WgXcQ", "phone"],
  ["/live/dQw4w9WgXcQ", "phone"],
  ["/shorts/dQw4w9WgXcQ", null],
  ["/", null],
])("resolves %s on the phone site to %s", (path, mode) => {
  window.history.replaceState({}, "", path)
  expect(resolveYoutubeMode()).toBe(mode)
})

// Waiting for a bar that never comes ends in an error toast (adapter/player-attachment.ts).
it("waits for no controls bar in the phone's player", () => {
  expect(getYoutubeConfig({ mode: "phone" }).selectors.controlsBar).toBeUndefined()
})
