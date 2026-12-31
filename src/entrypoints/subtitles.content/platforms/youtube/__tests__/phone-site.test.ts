// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://m.youtube.com/watch?v=dQw4w9WgXcQ"}
import { expect, it } from "vitest"
import { getYoutubeConfig } from "../config"

// Waiting for a bar that never comes ends in an error toast (adapter/player-attachment.ts).
it("waits for no controls bar on the phone site", () => {
  expect(getYoutubeConfig({ mode: "watch" }).selectors.controlsBar).toBeUndefined()
})
