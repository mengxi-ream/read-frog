// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://m.youtube.com/" }
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  CAPTION_TRACK_PICKED_TYPE,
  YOUTUBE_PHONE_NAVIGATE_FINISH_EVENT,
} from "@/utils/constants/subtitles"
import { initYoutubeSubtitles } from "../init-youtube-subtitles"

const mocks = vi.hoisted(() => ({
  createAdapter: vi.fn<(...args: any[]) => any>(),
  destroyAdapter: vi.fn<() => void>(),
  checkSourceTrack: vi.fn<() => Promise<void>>(),
  mountUI: vi.fn<(...args: any[]) => any>(),
  unmountUI: vi.fn<() => void>(),
  mountSheet: vi.fn<(...args: any[]) => any>(),
  unmountSheet: vi.fn<() => void>(),
  keepButton: vi.fn<(...args: any[]) => any>(),
  removeButton: vi.fn<() => void>(),
}))

vi.mock("../platforms/youtube", () => ({ createYoutubeSubtitlesAdapter: mocks.createAdapter }))
vi.mock("../platforms/youtube/caption-track-listener", () => ({
  createYoutubeCaptionTrackListener: () => ({ start: () => {}, stop: () => {} }),
}))
vi.mock("../platforms/youtube/phone-translate-button", () => ({
  keepPhoneTranslateButton: mocks.keepButton,
}))
vi.mock("../renderer/mount-shorts-translate-button", () => ({
  createShortsTranslateButtonMount: () => ({ mount: () => {}, dispose: () => {} }),
}))
vi.mock("../renderer/mount-subtitles-menu-sheet", () => ({
  mountSubtitlesMenuSheet: mocks.mountSheet,
}))
vi.mock("../renderer/mount-subtitles-sidebar", () => ({
  mountSubtitlesSidebar: () => {},
  unmountSubtitlesSidebar: () => {},
}))
vi.mock("../renderer/mount-subtitles-ui", () => ({
  mountSubtitlesUI: mocks.mountUI,
  unmountSubtitlesUI: mocks.unmountUI,
}))
vi.mock("../bind-subtitles-toggle-shortcut", () => ({
  bindSubtitlesToggleShortcut: async () => () => {},
}))

const invalidationCallbacks: Array<() => void> = []

async function flush() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

async function loadAt(path: string) {
  window.history.pushState({}, "", path)
  initYoutubeSubtitles({
    onInvalidated: (callback: () => void) => invalidationCallbacks.push(callback),
  } as any)
  await flush()
}

async function navigateTo(path: string) {
  window.history.pushState({}, "", path)
  window.dispatchEvent(new Event(YOUTUBE_PHONE_NAVIGATE_FINISH_EVENT))
  await flush()
}

describe("initYoutubeSubtitles on the phone site", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createAdapter.mockImplementation(() => ({
      initialize: async () => {},
      destroy: mocks.destroyAdapter,
      handleSourceTrackChanged: mocks.checkSourceTrack,
    }))
    mocks.mountUI.mockResolvedValue(undefined)
    mocks.mountSheet.mockReturnValue(mocks.unmountSheet)
    mocks.keepButton.mockReturnValue(mocks.removeButton)
  })

  afterEach(() => {
    for (const callback of invalidationCallbacks.splice(0)) callback()
  })

  it("starts with the first video opened, and keeps its session for the next one", async () => {
    await loadAt("/")
    expect(mocks.createAdapter).not.toHaveBeenCalled()

    await navigateTo("/watch?v=first")
    await navigateTo("/watch?v=next")

    expect(mocks.createAdapter).toHaveBeenCalledOnce()
    expect(mocks.mountSheet).toHaveBeenCalledOnce()
    expect(mocks.keepButton).toHaveBeenCalledOnce()
    expect(mocks.destroyAdapter).not.toHaveBeenCalled()
  })

  it("follows the caption track picked in YouTube's own settings, while on a video", async () => {
    const pick = () =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: CAPTION_TRACK_PICKED_TYPE },
          origin: window.location.origin,
        }),
      )
    await loadAt("/watch?v=first")

    pick()
    expect(mocks.checkSourceTrack).toHaveBeenCalledOnce()

    await navigateTo("/")
    pick()
    expect(mocks.checkSourceTrack).toHaveBeenCalledOnce()
  })

  // The player stays in the page, and a Short plays in it.
  it.each(["/", "/shorts/short"])("takes everything away on the way to %s", async (path) => {
    await loadAt("/watch?v=first")
    await navigateTo(path)

    expect(mocks.destroyAdapter).toHaveBeenCalledOnce()
    expect(mocks.unmountUI).toHaveBeenCalledOnce()
    expect(mocks.unmountSheet).toHaveBeenCalledOnce()
    expect(mocks.removeButton).toHaveBeenCalledOnce()

    await navigateTo("/watch?v=second")
    expect(mocks.createAdapter).toHaveBeenCalledTimes(2)
    expect(mocks.keepButton).toHaveBeenCalledTimes(2)
  })
})
