// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as configStorage from "@/utils/config/storage"
import { YoutubeSubtitlesFetcher } from "@/utils/subtitles/fetchers/youtube"
import { SourceSubtitlesCache } from "../source-subtitles-cache"

const PLAYER_DATA = {
  videoId: "test123",
  captionTracks: [
    {
      baseUrl: "https://www.youtube.com/api/timedtext?v=test123&lang=en&kind=asr",
      languageCode: "en",
      kind: "asr",
      vssId: "a.en",
    },
  ],
  audioCaptionTracks: [],
  device: null,
  cver: null,
  playerState: 1,
  selectedTrackLanguageCode: "en",
  selectedTrackVssId: "a.en",
  defaultCaptionTrackIndex: null,
  cachedTimedtextUrl: null,
}
const EVENTS = [
  {
    tStartMs: 0,
    dDurationMs: 4000,
    wWinId: 1,
    segs: [{ utf8: "so" }, { utf8: " here", tOffsetMs: 400 }, { utf8: " we", tOffsetMs: 800 }],
  },
  { tStartMs: 1990, dDurationMs: 2010, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
  {
    tStartMs: 2000,
    dDurationMs: 4000,
    wWinId: 1,
    segs: [{ utf8: "go" }, { utf8: " again", tOffsetMs: 400 }],
  },
]

function setSwitch(aiSegmentation: boolean) {
  vi.spyOn(configStorage, "getLocalConfig").mockResolvedValue({
    videoSubtitles: { aiSegmentation },
  } as any)
}

describe("SourceSubtitlesCache on YouTube auto captions", () => {
  beforeEach(() => {
    Object.defineProperty(window, "location", {
      value: {
        href: "https://www.youtube.com/watch?v=test123",
        search: "?v=test123",
        origin: "https://www.youtube.com",
        pathname: "/watch",
        hostname: "www.youtube.com",
      },
      writable: true,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ["", false],
    [" and an export has parsed them for it", true],
  ])("reloads them once the AI segmentation switch has changed%s", async (_name, exported) => {
    const fetcher = new YoutubeSubtitlesFetcher()
    vi.spyOn(fetcher as any, "requestPlayerData").mockResolvedValue({
      success: true,
      data: PLAYER_DATA,
    })
    const download = vi.spyOn(fetcher as any, "fetchWithRetry").mockResolvedValue(EVENTS)
    const cache = new SourceSubtitlesCache({
      config: { getVideoId: () => "test123" } as any,
      getFetcher: () => fetcher,
    })
    const load = async () =>
      (await cache.getOrLoadSourceSubtitles()).map((fragment) => fragment.text).filter(Boolean)

    setSwitch(false)
    expect((await load()).length).toBeLessThan(5)

    setSwitch(true)
    // The translated export asks the fetcher the player uses, not this cache.
    if (exported) await fetcher.fetch()
    expect(await load()).toEqual(["so", "here", "we", "go", "again"])

    await load()
    expect(download).toHaveBeenCalledTimes(2)
  })
})
