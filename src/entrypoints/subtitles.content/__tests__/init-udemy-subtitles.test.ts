// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://www.udemy.com/course/course/learn/lecture/7" }

import { describe, expect, it, vi } from "vitest"
import { initUdemySubtitles } from "../init-udemy-subtitles"

const mocks = vi.hoisted(() => ({
  pollPlayerSubtitles: vi.fn<(...args: any[]) => void>(),
  handleSourceTrackChanged: vi.fn<() => Promise<void>>(() => Promise.resolve()),
}))

vi.mock("../poll-player-subtitles", () => ({ pollPlayerSubtitles: mocks.pollPlayerSubtitles }))
vi.mock("../platforms/udemy/translate-button", () => ({
  mountUdemyTranslateButton: vi.fn<(...args: any[]) => void>(),
  removeUdemyTranslateButton: vi.fn<() => void>(),
}))
vi.mock("../universal-adapter", () => ({
  UniversalVideoAdapter: class {
    handleSourceTrackChanged = mocks.handleSourceTrackChanged
  },
}))

describe("initUdemySubtitles", () => {
  it("checks the source track on every poll that finds the same video", () => {
    initUdemySubtitles({ onInvalidated: vi.fn<(...args: any[]) => void>() } as any)

    const { onStay } = mocks.pollPlayerSubtitles.mock.lastCall![1]
    onStay()
    expect(mocks.handleSourceTrackChanged).toHaveBeenCalledOnce()
  })
})
