// @vitest-environment jsdom
import type { SubtitlesPlatform } from "@/types/config/subtitles"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { subtitlesSettingsPanelOpenAtom, subtitlesStore } from "../../../atoms"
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

function setDuration(video: HTMLVideoElement, durationSec: number) {
  Object.defineProperty(video, "duration", { value: durationSec, configurable: true })
  act(() => {
    video.dispatchEvent(new Event("durationchange"))
  })
}

function renderRow({
  platform = "youtube",
  video,
  requestAiSubtitles = vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
}: {
  platform?: SubtitlesPlatform
  video: HTMLVideoElement | null
  requestAiSubtitles?: () => Promise<void>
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
        } as any
      }
    >
      <RequestAiSubtitlesItem />
    </SubtitlesProviders>,
  )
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
  })

  it("says how long a 20-min YouTube video would take", () => {
    const button = renderRow({ video: videoLasting(20 * 60) })
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
  })

  it("says a short X clip's wait in seconds", () => {
    const button = renderRow({ platform: "xcom", video: videoLasting(60) })
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.seconds(10)")
  })

  it("says nothing until the video's length is known, then follows it", () => {
    const video = videoLasting(Number.NaN)
    const button = renderRow({ video })
    expect(button.textContent).toBe("")

    setDuration(video, 3 * 60)
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.seconds(45)")
  })

  it("says nothing for a live stream or without a video", () => {
    expect(renderRow({ video: videoLasting(Number.POSITIVE_INFINITY) }).textContent).toBe("")
    cleanup()
    expect(renderRow({ video: null }).textContent).toBe("")
  })

  it("shows a free account the plan it lacks instead of the wait", () => {
    account.plan = "free"
    const button = renderRow({ video: videoLasting(20 * 60) })
    expect(button.textContent).toBe("Pro")
  })

  it("shows a guest the plan it would still lack once signed in", () => {
    Object.assign(account, { isSignedIn: false, plan: undefined })
    expect(renderRow({ video: videoLasting(20 * 60) }).textContent).toBe("Pro")
  })

  it("shows a session the server has ended, or the old server's 403, the plan", () => {
    Object.assign(account, { status: 401, plan: undefined })
    expect(renderRow({ video: videoLasting(20 * 60) }).textContent).toBe("Pro")
    cleanup()
    Object.assign(account, { status: 403 })
    expect(renderRow({ video: videoLasting(20 * 60) }).textContent).toBe("Pro")
  })

  it("shows nothing while the account is still being read, so no wait flashes before a badge", () => {
    Object.assign(account, { plan: undefined, isFetching: true })
    expect(renderRow({ video: videoLasting(20 * 60) }).textContent).toBe("")
    cleanup()
    Object.assign(account, { isSessionPending: true, isFetching: false, plan: "free" })
    expect(renderRow({ video: videoLasting(20 * 60) }).textContent).toBe("")
  })

  it("falls back to the wait when the usage cannot be read", () => {
    Object.assign(account, { plan: undefined, status: 500 })
    const button = renderRow({ video: videoLasting(20 * 60) })
    expect(button.textContent).toBe("subtitles.aiSubtitlesEstimate.minutes(2)")
  })

  it("reads the account only while the panel is open", () => {
    subtitlesStore.set(subtitlesSettingsPanelOpenAtom, false)
    renderRow({ video: videoLasting(20 * 60) })
    expect(account.enabled).not.toContain(true)

    act(() => subtitlesStore.set(subtitlesSettingsPanelOpenAtom, true))
    expect(account.enabled.at(-1)).toBe(true)
  })

  it("swaps the estimate for the spinner once asked", async () => {
    let finish: () => void = () => {}
    const button = renderRow({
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
