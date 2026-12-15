// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://www.coursera.org/learn/course/lecture/MUaTD/name" }

import { describe, expect, it, vi } from "vitest"
import { initCourseraSubtitles } from "../init-coursera-subtitles"

const mocks = vi.hoisted(() => ({
  pollPlayerSubtitles: vi.fn<(...args: any[]) => void>(),
  handleSourceTrackChanged: vi.fn<() => Promise<void>>(() => Promise.resolve()),
}))

vi.mock("../poll-player-subtitles", () => ({ pollPlayerSubtitles: mocks.pollPlayerSubtitles }))
vi.mock("../platforms/coursera/translate-button", () => ({
  mountCourseraTranslateButton: vi.fn<(...args: any[]) => void>(),
  removeCourseraTranslateButton: vi.fn<() => void>(),
}))
vi.mock("../universal-adapter", () => ({
  UniversalVideoAdapter: class {
    handleSourceTrackChanged = mocks.handleSourceTrackChanged
  },
}))

describe("initCourseraSubtitles", () => {
  it("checks the source track on every poll that finds the same video", () => {
    initCourseraSubtitles({ onInvalidated: vi.fn<(...args: any[]) => void>() } as any)

    const { onStay } = mocks.pollPlayerSubtitles.mock.lastCall![1]
    onStay()
    expect(mocks.handleSourceTrackChanged).toHaveBeenCalledOnce()
  })
})
