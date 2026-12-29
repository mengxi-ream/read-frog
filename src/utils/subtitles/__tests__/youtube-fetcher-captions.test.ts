// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  ENSURE_SUBTITLES_REQUEST_TYPE,
  TURN_OFF_SUBTITLES_REQUEST_TYPE,
} from "@/utils/constants/subtitles"
import { YoutubeSubtitlesFetcher } from "../fetchers/youtube"

const postMessageRequest = vi.hoisted(() =>
  vi.fn<(responseType: string, message: Record<string, unknown>) => Promise<unknown>>(),
)
vi.mock("@/utils/subtitles/fetchers/post-message-request", () => ({ postMessageRequest }))

/** What the page script answers to each request to turn captions on, in turn. */
function answers(...replies: unknown[]) {
  for (const reply of replies) postMessageRequest.mockResolvedValueOnce(reply)
}

const turnOffs = () =>
  postMessageRequest.mock.calls
    .map(([, message]) => message)
    .filter((message) => message.type === TURN_OFF_SUBTITLES_REQUEST_TYPE)

async function ensure(fetcher: YoutubeSubtitlesFetcher, videoId = "frog") {
  await (
    fetcher as unknown as { ensureSubtitlesEnabled: (id: string) => Promise<void> }
  ).ensureSubtitlesEnabled(videoId)
}

beforeEach(() => {
  postMessageRequest.mockReset()
})

describe("YoutubeSubtitlesFetcher.restorePlayerCaptions", () => {
  it("turns off captions it turned on, once, and hands back what the player remembered", async () => {
    const fetcher = new YoutubeSubtitlesFetcher()
    answers({ turnedOn: true, stickyCaptions: null })
    await ensure(fetcher)
    expect(postMessageRequest.mock.calls[0]![1]).toMatchObject({
      type: ENSURE_SUBTITLES_REQUEST_TYPE,
    })

    await fetcher.restorePlayerCaptions()
    await fetcher.restorePlayerCaptions()

    expect(turnOffs()).toEqual([
      { type: TURN_OFF_SUBTITLES_REQUEST_TYPE, videoId: "frog", stickyCaptions: null },
    ])
  })

  it("keeps what the player remembered before the first time it turned them on", async () => {
    const fetcher = new YoutubeSubtitlesFetcher()
    answers({ turnedOn: true, stickyCaptions: "earlier" }, { turnedOn: false })
    await ensure(fetcher)
    await ensure(fetcher)
    await fetcher.restorePlayerCaptions()
    expect(turnOffs()).toEqual([expect.objectContaining({ stickyCaptions: "earlier" })])
  })

  it.each([
    ["were on already", { turnedOn: false }],
    // A page script from before an update answers without saying.
    ["may have been on", {}],
    ["got no answer", null],
  ])("leaves captions that %s", async (_, reply) => {
    const fetcher = new YoutubeSubtitlesFetcher()
    answers(reply)
    await ensure(fetcher)
    await fetcher.restorePlayerCaptions()
    expect(turnOffs()).toEqual([])
  })

  // The subtitles feature never gives them back: it hides them under its own.
  it("forgets them when it is cleaned up", async () => {
    const fetcher = new YoutubeSubtitlesFetcher()
    answers({ turnedOn: true, stickyCaptions: null })
    await ensure(fetcher)
    fetcher.cleanup()
    await fetcher.restorePlayerCaptions()
    expect(turnOffs()).toEqual([])
  })
})
