// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { ParagraphGesture } from "@/types/config/translate"
import type { Point } from "@/types/dom"
import { afterEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { registerParagraphGestures } from "../paragraph-gestures"

const mocks = vi.hoisted(() => ({
  blockAt: vi.fn<(point: { x: number; y: number }) => Element | null>(),
  taps: {} as import("../touch-taps").TapListeners,
}))

vi.mock("@/utils/host/dom/find", () => ({ findNearestAncestorBlockNodeAt: mocks.blockAt }))
vi.mock("../touch-taps", () => ({
  watchTaps: (listeners: import("../touch-taps").TapListeners) => {
    mocks.taps = listeners
    return () => {}
  },
}))

function configWith(paragraph: ParagraphGesture): Config {
  const { pageTranslation } = DEFAULT_CONFIG
  return {
    ...DEFAULT_CONFIG,
    pageTranslation: {
      ...pageTranslation,
      gestures: { ...pageTranslation.gestures, paragraph },
    },
  }
}

const ON_PARAGRAPH: Point = { x: 10, y: 10 }
const IN_MARGIN: Point = { x: 10, y: 60 }

describe("registerParagraphGestures", () => {
  let stop: () => void

  afterEach(() => {
    stop()
    vi.clearAllMocks()
    document.body.replaceChildren()
  })

  function setUp(gesture: ParagraphGesture) {
    document.body.innerHTML = "<article><p>One.</p><p>Two.</p></article>"
    const article = document.querySelector("article")!
    const paragraph = document.querySelector("p")!
    mocks.blockAt.mockImplementation((point) => (point === ON_PARAGRAPH ? paragraph : article))
    const onTrigger = vi.fn<(block: Element, config: Config) => void>()
    let config = configWith(gesture)
    stop = registerParagraphGestures({ getConfig: async () => config, onTrigger })
    return {
      paragraph,
      onTrigger,
      change: (next: ParagraphGesture) => (config = configWith(next)),
      turnPageTranslationOff: () => {
        config = { ...config, pageTranslation: { ...config.pageTranslation, enabled: false } }
      },
    }
  }

  it.each([
    ["first", [IN_MARGIN, ON_PARAGRAPH]],
    ["second", [ON_PARAGRAPH, IN_MARGIN]],
  ])("translates the paragraph when the %s finger is in the margin beside it", async (_, taps) => {
    const { paragraph, onTrigger } = setUp("twoFingerTap")
    mocks.taps.onTap!(taps)
    await vi.waitFor(() => expect(onTrigger).toHaveBeenCalledOnce())
    expect(onTrigger.mock.calls[0]![0]).toBe(paragraph)
  })

  it("follows a change made on the settings page while this page was behind it", async () => {
    const { onTrigger, change } = setUp("twoFingerTap")
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(false))
    change("doubleTap")
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(true))

    mocks.taps.onTap!([ON_PARAGRAPH, ON_PARAGRAPH])
    mocks.taps.onDoubleTap!(ON_PARAGRAPH)
    await vi.waitFor(() => expect(onTrigger).toHaveBeenCalled())
    expect(onTrigger).toHaveBeenCalledOnce()
  })

  it.each([
    ["the gesture changes", "change"],
    ["page translation is turned off", "turnPageTranslationOff"],
  ] as const)("gives double taps back to a page in front once %s", async (_, turnOff) => {
    const page = setUp("doubleTap")
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(true))
    page[turnOff]("twoFingerTap")
    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, { changedAt: turnOff })
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(false))
  })
})
