// @vitest-environment jsdom

import type { ContentScriptContext } from "#imports"
import type { PlatformConfig } from "../platforms"
import type { UniversalVideoAdapter } from "../universal-adapter"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PLAYER_WATCH_POLL_INTERVAL_MS } from "@/utils/constants/subtitles"
import { getCourseraVideoItemId, parseCourseraVideoItemId } from "@/utils/subtitles/video-id"
import { pollPlayerSubtitles } from "../poll-player-subtitles"

const calls = vi.hoisted(() => [] as string[])
const shortcut = vi.hoisted(() => ({ bound: Promise.resolve() }))
vi.mock("../renderer/mount-subtitles-ui", () => ({
  mountSubtitlesUI: async () => {
    calls.push("mount")
  },
  unmountSubtitlesUI: () => {
    calls.push("unmount")
  },
}))
vi.mock("../renderer/mount-subtitles-sidebar", () => ({ mountSubtitlesSidebar: () => {} }))
vi.mock("../bind-subtitles-toggle-shortcut", () => ({
  bindSubtitlesToggleShortcut: async () => {
    await shortcut.bound
    return () => {}
  },
}))

let videoId: string | null
let invalidated: Array<() => void>

function addPlayer(): HTMLElement {
  const player = document.createElement("div")
  player.className = "player"
  document.body.append(player)
  return player
}

function start(
  hooks: { selectPlayer?: () => void; onStay?: () => void; onLeave?: () => void } = {},
) {
  const adapter = {
    initialize: vi.fn<() => Promise<void>>(async () => {
      calls.push("initialize")
    }),
    notifyNavigation: vi.fn<() => void>(() => {
      calls.push("navigate")
    }),
    notifyLeave: vi.fn<() => void>(() => {
      calls.push("leave")
    }),
  }
  const config = {
    platform: "bilibili",
    selectors: { video: ".player video", playerContainer: ".player" },
    events: {},
    getVideoId: () => videoId,
  } satisfies PlatformConfig
  const ctx = { onInvalidated: (callback: () => void) => invalidated.push(callback) }
  pollPlayerSubtitles(ctx as unknown as ContentScriptContext, {
    adapter: adapter as unknown as UniversalVideoAdapter,
    config,
    ...hooks,
  })
  return adapter
}

async function tick() {
  await vi.advanceTimersByTimeAsync(PLAYER_WATCH_POLL_INTERVAL_MS)
}

beforeEach(() => {
  vi.useFakeTimers()
  calls.length = 0
  invalidated = []
  videoId = "video/1"
  shortcut.bound = Promise.resolve()
  document.body.innerHTML = ""
})

afterEach(() => {
  invalidated.forEach((callback) => callback())
  vi.useRealTimers()
})

describe("pollPlayerSubtitles", () => {
  it("waits for a player, then mounts and starts the adapter once", async () => {
    start()
    await tick()
    expect(calls).toEqual([])

    addPlayer()
    await tick()
    await tick()

    expect(calls).toEqual(["mount", "initialize"])
  })

  it("starts the adapter without waiting for the shortcut to bind", async () => {
    const binding = Promise.withResolvers<void>()
    shortcut.bound = binding.promise
    addPlayer()
    start()
    await tick()

    expect(calls).toEqual(["mount", "initialize"])
    binding.resolve()
  })

  it("remounts before telling the adapter about a new video or a new player", async () => {
    const player = addPlayer()
    start()
    await tick()
    calls.length = 0

    videoId = "video/2"
    await tick()
    expect(calls).toEqual(["mount", "navigate"])

    calls.length = 0
    player.remove()
    addPlayer()
    await tick()
    expect(calls).toEqual(["mount", "navigate"])
  })

  it("remounts a lab player when its video or source changes", async () => {
    window.history.pushState({}, "", "/learn/course/ungradedLab/lab-id/name/lab")
    const player = addPlayer()
    player.dataset.testid = "playerContainer"
    let video = document.createElement("video")
    video.setAttribute("src", "https://example.com/a.mp4?token=one")
    player.append(video)
    const first = getCourseraVideoItemId()!
    expect(parseCourseraVideoItemId(first)).toEqual({ courseSlug: "course", itemId: "lab-id" })
    videoId = first
    start({
      selectPlayer: () => {
        videoId = getCourseraVideoItemId()
      },
    })
    await tick()
    calls.length = 0

    video.setAttribute("src", "https://example.com/b.mp4?token=two")
    await tick()
    expect(getCourseraVideoItemId()).not.toBe(first)
    expect(calls).toEqual(["mount", "navigate"])

    calls.length = 0
    const second = getCourseraVideoItemId()
    video.remove()
    video = document.createElement("video")
    video.setAttribute("src", "https://example.com/b.mp4?token=two")
    player.append(video)
    await tick()
    expect(getCourseraVideoItemId()).not.toBe(second)
    expect(calls).toEqual(["mount", "navigate"])
  })

  it("tracks an initially empty source and retains query parameters in source changes", () => {
    window.history.pushState({}, "", "/learn/course/gradedLab/id/name/lab")
    const player = addPlayer()
    player.dataset.testid = "playerContainer"
    const video = document.createElement("video")
    player.append(video)
    const empty = getCourseraVideoItemId()
    expect(getCourseraVideoItemId()).toBe(empty)
    video.setAttribute("src", "https://example.com/video?token=one")
    const first = getCourseraVideoItemId()
    expect(first).not.toBe(empty)
    video.setAttribute("src", "https://example.com/video?token=two")
    expect(getCourseraVideoItemId()).not.toBe(first)
  })

  it("follows the player the page picks on the same tick", async () => {
    const players = [addPlayer(), addPlayer()]
    let active = 0
    start({
      selectPlayer: () => {
        players.forEach((player, index) => {
          player.className = index === active ? "player" : ""
        })
      },
    })
    await tick()
    calls.length = 0

    active = 1
    await tick()

    expect(calls).toEqual(["mount", "navigate"])
  })

  it("checks for a new video as soon as one starts playing", async () => {
    const player = addPlayer()
    start()
    await tick()
    calls.length = 0

    videoId = "video/2"
    player.append(document.createElement("video"))
    player.querySelector("video")!.dispatchEvent(new Event("playing"))
    await vi.advanceTimersByTimeAsync(0)

    expect(calls).toEqual(["mount", "navigate"])
  })

  it("calls onStay on every tick that finds the same player, and leaves a new video to the remount", async () => {
    addPlayer()
    const onStay = vi.fn<() => void>()
    start({ onStay })
    await tick()
    onStay.mockClear()

    await tick()
    await tick()
    expect(onStay).toHaveBeenCalledTimes(2)

    onStay.mockClear()
    videoId = "video/2"
    await tick()
    expect(onStay).not.toHaveBeenCalled()
  })

  it("cleans up when the page leaves the player, and comes back as a navigation", async () => {
    const player = addPlayer()
    const onLeave = vi.fn<() => void>()
    start({ onLeave })
    await tick()
    calls.length = 0

    player.remove()
    await tick()
    await tick()

    expect(onLeave).toHaveBeenCalledOnce()
    expect(calls).toEqual(["unmount", "leave"])

    calls.length = 0
    addPlayer()
    await tick()
    expect(calls).toEqual(["mount", "navigate"])
  })

  it("stops when the content script goes away", async () => {
    addPlayer()
    start()
    await tick()
    invalidated.forEach((callback) => callback())
    calls.length = 0

    videoId = "video/2"
    await tick()
    document.dispatchEvent(new Event("playing"))

    expect(calls).toEqual([])
  })
})
