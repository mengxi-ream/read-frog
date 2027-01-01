// @vitest-environment jsdom
import type { ContentScriptContext } from "#imports"
import type { PlatformConfig } from "../platforms"
import { describe, expect, it, vi } from "vitest"
import { SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import { getPageAiSubtitles } from "@/utils/subtitles/ai/page-ai-subtitles"
import { subtitlesSourceAtom, subtitlesStore, subtitlesVisibleAtom } from "../atoms"
import { aiFetcherFactories } from "../platforms/ai-fetcher"
import { bootstrapSubtitlesRuntime } from "../runtime"

const mocks = vi.hoisted(() => ({
  requestAiSubtitles: vi.fn<() => Promise<unknown>>(),
}))
vi.mock("@/utils/subtitles/ai/request-ai-subtitles", () => ({
  requestAiSubtitles: mocks.requestAiSubtitles,
}))

describe("the AI subtitles Chat's reader is told of", () => {
  it("follow the player's from the request to the end of the feature", async () => {
    let invalidate = () => {}
    expect(getPageAiSubtitles()).toBeNull()
    bootstrapSubtitlesRuntime({
      onInvalidated: (callback: () => void) => {
        const before = invalidate
        invalidate = () => (before(), callback())
        return () => {}
      },
    } as unknown as ContentScriptContext)
    expect(getPageAiSubtitles()).toEqual({ makingFor: null, loaded: null, showing: false })

    let finish: (made: unknown) => void = () => {}
    mocks.requestAiSubtitles.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const fetcher = aiFetcherFactories({
      createAiSubtitlesContext: async () => ({ videoId: "frog", url: "", durationSec: 60 }),
    } satisfies Pick<PlatformConfig, "createAiSubtitlesContext">).ai!()
    subtitlesStore.set(subtitlesSourceAtom, SUBTITLES_SOURCE.AI)
    subtitlesStore.set(subtitlesVisibleAtom, true)
    const fetching = fetcher.fetch()
    await vi.waitFor(() => expect(getPageAiSubtitles()?.makingFor).toBe("frog"))

    const lines = [{ start: 0, end: 1000, text: "Ribbit." }]
    finish({ segments: lines, detectedLanguage: "en" })
    await fetching
    const loaded = { videoId: "frog", language: "en", lines }
    expect(getPageAiSubtitles()).toEqual({ makingFor: null, loaded, showing: true })

    subtitlesStore.set(subtitlesVisibleAtom, false)
    expect(getPageAiSubtitles()).toEqual({ makingFor: null, loaded, showing: false })

    subtitlesStore.set(subtitlesVisibleAtom, true)
    subtitlesStore.set(subtitlesSourceAtom, SUBTITLES_SOURCE.NATIVE)
    expect(getPageAiSubtitles()?.showing).toBe(false)

    fetcher.cleanup()
    expect(getPageAiSubtitles()?.loaded).toBeNull()

    invalidate()
    expect(getPageAiSubtitles()).toBeNull()
  })
})
