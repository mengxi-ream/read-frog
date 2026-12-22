// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NoSubtitlesPrompt } from "../no-subtitles-prompt"
import { SubtitlesUIContext } from "../subtitles-ui-context"

const mocks = vi.hoisted(() => ({
  account: {
    isSignedIn: true,
    isSessionPending: false,
    isSessionUnread: false,
    status: null as number | null,
    usage: undefined as { plan: string; remainingMinutes: number } | undefined,
    isFetching: false,
  },
  canBuyCreditPack: vi.fn<() => Promise<boolean>>(),
  sendMessage: vi.fn<(name: string, data: { url: string }) => Promise<void>>(),
}))
vi.mock("@/components/usage/ai-subtitles-usage", () => ({
  useAiSubtitlesUsage: () => ({
    isSignedIn: mocks.account.isSignedIn,
    isSessionPending: mocks.account.isSessionPending,
    isSessionUnread: mocks.account.isSessionUnread,
    status: mocks.account.status,
    usageQuery: { data: mocks.account.usage, isFetching: mocks.account.isFetching },
  }),
}))
vi.mock("@/utils/credit-packs", () => ({ canBuyCreditPack: mocks.canBuyCreditPack }))
vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))

async function renderPrompt({ live = false, privateVideo = false, offerable = true } = {}) {
  const requestAiSubtitles = vi.fn<() => Promise<void>>().mockResolvedValue()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SubtitlesUIContext
        value={
          {
            requestAiSubtitles,
            isLiveContent: async () => live,
            isPrivateVideo: async () => privateVideo,
            canOfferAiSubtitles: async () => offerable,
          } as any
        }
      >
        <NoSubtitlesPrompt />
      </SubtitlesUIContext>
    </QueryClientProvider>,
  )
  await act(async () => {})
  return { requestAiSubtitles }
}

describe("NoSubtitlesPrompt", () => {
  beforeEach(() => {
    Object.assign(mocks.account, {
      isSignedIn: true,
      isSessionPending: false,
      isSessionUnread: false,
      status: null,
      usage: { plan: "pro", remainingMinutes: 60 },
      isFetching: false,
    })
    mocks.canBuyCreditPack.mockReset().mockResolvedValue(false)
    mocks.sendMessage.mockReset().mockResolvedValue()
  })

  it.each([
    ["a guest", { isSignedIn: false, usage: undefined }],
    ["a free account", { usage: { plan: "free", remainingMinutes: 0 } }],
    ["a session the server ended", { status: 401, usage: undefined }],
  ])("sends %s to pricing", async (_, account) => {
    Object.assign(mocks.account, account)
    const { requestAiSubtitles } = await renderPrompt()

    fireEvent.click(screen.getByRole("button", { name: "action.upgrade" }))

    const url = new URL(mocks.sendMessage.mock.calls[0]![1].url)
    expect(url.pathname).toBe("/pricing")
    expect(url.searchParams.get("entry")).toBe("extension_video_quota")
    expect(requestAiSubtitles).not.toHaveBeenCalled()
  })

  it.each([
    ["a paid account", {}],
    ["an account whose usage could not be read", { usage: undefined, status: 500 }],
    [
      "an account whose session could not be read",
      { isSignedIn: false, isSessionUnread: true, usage: undefined },
    ],
  ])("requests AI subtitles once for %s", async (_, account) => {
    Object.assign(mocks.account, account)
    const { requestAiSubtitles } = await renderPrompt()
    requestAiSubtitles.mockReturnValue(new Promise(() => {}))
    const button = screen.getByRole("button", { name: "subtitles.noSubtitlesPrompt.transcribe" })

    fireEvent.click(button)
    fireEvent.click(button)

    expect(requestAiSubtitles).toHaveBeenCalledOnce()
  })

  it.each([
    ["pro", false, "action.upgrade"],
    ["ultra", true, "action.buySubtitleMinutePack"],
  ])("offers %s without minutes left what it can buy", async (plan, buyable, label) => {
    mocks.account.usage = { plan, remainingMinutes: 0 }
    mocks.canBuyCreditPack.mockResolvedValue(buyable)
    await renderPrompt()

    expect(await screen.findByRole("button", { name: label })).toBeInTheDocument()
  })

  it.each([
    ["a live stream", { live: true }, {}],
    ["a private video", { privateVideo: true }, {}],
    ["a video the site rules out", { offerable: false }, {}],
    ["an account still being read", {}, { usage: undefined, isFetching: true }],
  ])("offers nothing for %s", async (_, video, account) => {
    Object.assign(mocks.account, account)
    await renderPrompt(video)

    expect(screen.getByText("subtitles.noSubtitlesPrompt.none")).toBeInTheDocument()
    expect(screen.queryByRole("button")).toBeNull()
  })
})
