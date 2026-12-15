// @vitest-environment jsdom
import type { SubtitlesPlatform } from "@/types/config/subtitles"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import {
  adPlayingAtom,
  subtitlesSettingsPanelOpenAtom,
  subtitlesSourceAtom,
  subtitlesStore,
  subtitlesVisibleAtom,
} from "../../../atoms"
import { SubtitlesProviders } from "../../subtitles-ui-context"
import { RequestAiSubtitlesItem } from "../components/request-ai-subtitles-item"

// The setup file's `t` drops substitutions; these tests need the number that goes in.
vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, substitutions?: unknown[]) =>
      substitutions ? `${key}(${substitutions.join(",")})` : key,
  },
}))

// The account as the row reads it: signed in on Pro unless a test says otherwise.
const account = vi.hoisted(() => ({
  isSignedIn: true,
  isSessionPending: false,
  status: null as number | null,
  plan: "pro" as string | undefined,
  isFetching: false,
  enabled: [] as boolean[],
}))
vi.mock("@/components/usage/ai-subtitles-usage", () => ({
  useAiSubtitlesUsage: ({ enabled }: { enabled?: boolean } = {}) => {
    account.enabled.push(!!enabled)
    return {
      isSignedIn: account.isSignedIn,
      isSessionPending: account.isSessionPending,
      status: account.status,
      usageQuery: {
        data: account.plan === undefined ? undefined : { plan: account.plan },
        isFetching: account.isFetching,
      },
    }
  },
}))

function videoLasting(durationSec: number) {
  const video = document.createElement("video")
  Object.defineProperty(video, "duration", { value: durationSec, configurable: true })
  return video
}

// Lets the platform's live and private checks, which the row waits for, answer.
async function settle() {
  await act(async () => {})
}

async function setDuration(video: HTMLVideoElement, durationSec: number) {
  Object.defineProperty(video, "duration", { value: durationSec, configurable: true })
  act(() => {
    video.dispatchEvent(new Event("durationchange"))
  })
  await settle()
}

async function renderRow({
  platform = "youtube",
  video,
  requestAiSubtitles = vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  isLiveContent = vi.fn<() => Promise<boolean>>().mockResolvedValue(false),
  isPrivateVideo = vi.fn<() => Promise<boolean>>().mockResolvedValue(false),
}: {
  platform?: SubtitlesPlatform
  video: HTMLVideoElement | null
  requestAiSubtitles?: () => Promise<void>
  isLiveContent?: () => Promise<boolean>
  isPrivateVideo?: () => Promise<boolean>
}) {
  render(
    <SubtitlesProviders
      adapter={
        {
          platform,
          embedded: false,
          supportsAiSubtitles: true,
          supportsSidebar: false,
          getControlsConfig: () => undefined,
          getVideoElement: () => video,
          requestAiSubtitles,
          isLiveContent,
          isPrivateVideo,
        } as any
      }
    >
      <RequestAiSubtitlesItem />
    </SubtitlesProviders>,
  )
  await settle()
  return screen.getByRole("button", { name: "subtitles.requestAiSubtitles" })
}

describe("the Request AI subtitles row", () => {
  beforeEach(() => {
    subtitlesStore.set(subtitlesSettingsPanelOpenAtom, true)
    Object.assign(account, {
      isSignedIn: true,
      isSessionPending: false,
      status: null,
      plan: "pro",
      isFetching: false,
      enabled: [],
    })
  })

  afterEach(() => {
    cleanup()
    subtitlesStore.set(subtitlesSettingsPanelOpenAtom, false)
    subtitlesStore.set(adPlayingAtom, false)
    subtitlesStore.set(subtitlesSourceAtom, SUBTITLES_SOURCE.NATIVE)
    subtitlesStore.set(subtitlesVisibleAtom, false)
  })

  it("says how long a 20-min YouTube video would take", async () => {
    const button = await renderRow({ video: videoLasting(20 * 60) })
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
  })

  it("says a short X clip's wait in seconds", async () => {
    const button = await renderRow({ platform: "xcom", video: videoLasting(60) })
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.seconds(10)")
  })

  it("says nothing until the video's length is known, then follows it", async () => {
    const video = videoLasting(Number.NaN)
    const button = await renderRow({ video })
    expect(button.textContent).toBe("")

    await setDuration(video, 3 * 60)
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.seconds(45)")
  })

  it("says nothing for a live stream or without a video", async () => {
    expect((await renderRow({ video: videoLasting(Number.POSITIVE_INFINITY) })).textContent).toBe(
      "",
    )
    cleanup()
    expect((await renderRow({ video: null })).textContent).toBe("")
  })

  it("says nothing while an ad plays, whose length the video element has then", async () => {
    act(() => subtitlesStore.set(adPlayingAtom, true))
    const video = videoLasting(15)
    const button = await renderRow({ video })
    expect(button.textContent).toBe("")

    act(() => subtitlesStore.set(adPlayingAtom, false))
    await setDuration(video, 20 * 60)
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
  })

  it("says nothing for a video the click would refuse as live, such as a live stream's replay", async () => {
    const button = await renderRow({
      video: videoLasting(2 * 60 * 60),
      isLiveContent: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    })
    expect(button.textContent).toBe("")
  })

  it("says nothing for a private YouTube video, which the click would refuse", async () => {
    const button = await renderRow({
      video: videoLasting(20 * 60),
      isPrivateVideo: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    })
    expect(button.textContent).toBe("")
  })

  it("shows the wait when the private check fails, as the click asks again", async () => {
    const button = await renderRow({
      video: videoLasting(20 * 60),
      isPrivateVideo: vi.fn<() => Promise<boolean>>().mockRejectedValue(new Error("no player")),
    })
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
  })

  it("says nothing until the live check answers, and shows the wait if it fails", async () => {
    let answer: (live: boolean) => void = () => {}
    const button = await renderRow({
      video: videoLasting(20 * 60),
      isLiveContent: () =>
        new Promise<boolean>((resolve) => {
          answer = resolve
        }),
    })
    expect(button.textContent).toBe("")

    await act(async () => answer(false))
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
    cleanup()

    const failing = await renderRow({
      video: videoLasting(20 * 60),
      isLiveContent: vi.fn<() => Promise<boolean>>().mockRejectedValue(new Error("no player")),
    })
    expect(failing.textContent).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
  })

  it("asks again when the length changes, as an X broadcast still live grows", async () => {
    const video = videoLasting(60)
    const isLiveContent = vi.fn<() => Promise<boolean>>().mockResolvedValue(false)
    const button = await renderRow({ platform: "xcom", video, isLiveContent })
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.seconds(10)")

    isLiveContent.mockResolvedValue(true)
    await setDuration(video, 90)
    expect(button.textContent).toBe("")
  })

  it("says no wait once this video's AI subtitles are made, also with subtitles turned off", async () => {
    act(() => {
      subtitlesStore.set(subtitlesSourceAtom, SUBTITLES_SOURCE.AI)
      subtitlesStore.set(subtitlesVisibleAtom, false)
    })
    // Turned off, the row offers them again, and a click brings the made ones back at once.
    const button = await renderRow({ video: videoLasting(20 * 60) })
    expect(button.textContent).toBe("")

    act(() => subtitlesStore.set(subtitlesSourceAtom, SUBTITLES_SOURCE.NATIVE))
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
  })

  it("shows a free account the plan it lacks instead of the wait", async () => {
    account.plan = "free"
    const button = await renderRow({ video: videoLasting(20 * 60) })
    expect(button.textContent).toBe("Pro")
  })

  it("shows a guest the plan it would still lack once signed in", async () => {
    Object.assign(account, { isSignedIn: false, plan: undefined })
    expect((await renderRow({ video: videoLasting(20 * 60) })).textContent).toBe("Pro")
  })

  it("shows a session the server has ended, or the old server's 403, the plan", async () => {
    Object.assign(account, { status: 401, plan: undefined })
    expect((await renderRow({ video: videoLasting(20 * 60) })).textContent).toBe("Pro")
    cleanup()
    Object.assign(account, { status: 403 })
    expect((await renderRow({ video: videoLasting(20 * 60) })).textContent).toBe("Pro")
  })

  it("shows nothing while the account is still being read, so no wait flashes before a badge", async () => {
    Object.assign(account, { plan: undefined, isFetching: true })
    expect((await renderRow({ video: videoLasting(20 * 60) })).textContent).toBe("")
    cleanup()
    Object.assign(account, { isSessionPending: true, isFetching: false, plan: "free" })
    expect((await renderRow({ video: videoLasting(20 * 60) })).textContent).toBe("")
  })

  it("falls back to the wait when the usage cannot be read", async () => {
    Object.assign(account, { plan: undefined, status: 500 })
    const button = await renderRow({ video: videoLasting(20 * 60) })
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
  })

  it("reads the account only while the panel is open", async () => {
    subtitlesStore.set(subtitlesSettingsPanelOpenAtom, false)
    await renderRow({ video: videoLasting(20 * 60) })
    expect(account.enabled).not.toContain(true)

    act(() => subtitlesStore.set(subtitlesSettingsPanelOpenAtom, true))
    expect(account.enabled.at(-1)).toBe(true)
  })

  it("swaps the estimate for the spinner once asked", async () => {
    let finish: () => void = () => {}
    const button = await renderRow({
      video: videoLasting(20 * 60),
      requestAiSubtitles: () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    })

    fireEvent.click(button)
    expect(button.textContent).toBe("")
    expect(button.querySelector("svg.animate-spin")).not.toBeNull()

    await act(async () => finish())
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
  })
})
