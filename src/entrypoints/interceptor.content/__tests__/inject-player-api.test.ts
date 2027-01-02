// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
  CAPTION_TRACK_PICKED_TYPE,
  ENSURE_SUBTITLES_REQUEST_TYPE,
  PLAYER_DATA_REQUEST_TYPE,
  PLAYER_RESPONSE_PENDING_ERROR,
  TURN_OFF_SUBTITLES_REQUEST_TYPE,
} from "@/utils/constants/subtitles"
import { injectPlayerApi } from "../inject-player-api"

interface FakePlayerOptions {
  id: string
  mode: string
  videoId: string
  captionsPressed?: boolean
  // On the video already, but its player response has not arrived yet.
  responsePending?: boolean
  // The response's videoDetails.isPrivate: true only for a private video, not an unlisted one.
  isPrivate?: boolean
}

function addPlayer({
  id,
  mode,
  videoId,
  captionsPressed = false,
  responsePending = false,
  isPrivate = false,
}: FakePlayerOptions) {
  const player = Object.assign(document.createElement("div"), {
    getVideoData: () => ({ video_id: videoId }),
    getPlayerResponse: () =>
      responsePending
        ? {}
        : {
            videoDetails: { videoId, isLiveContent: false, isPrivate },
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  {
                    baseUrl: `https://www.youtube.com/api/timedtext?v=${videoId}&lang=ja&kind=asr`,
                    languageCode: "ja",
                    kind: "asr",
                    vssId: "a.ja",
                  },
                ],
              },
            },
          },
    getPlayerState: () => (responsePending ? 1 : -1),
    toggleSubtitles: vi.fn<() => void>(),
  })
  player.id = id
  player.className = `html5-video-player ${mode}`
  const button = document.createElement("button")
  button.className = "ytp-subtitles-button"
  button.setAttribute("aria-pressed", String(captionsPressed))
  player.append(button)
  document.body.append(player)
  return player
}

function ask(data: Record<string, unknown>) {
  const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { requestId: "request-1", ...data },
      origin: window.location.origin,
    }),
  )
  const reply = postMessage.mock.calls[0]?.[0]
  postMessage.mockRestore()
  return reply
}

describe("injectPlayerApi player lookup", () => {
  beforeAll(() => {
    injectPlayerApi()
  })

  beforeEach(() => {
    document.body.innerHTML = ""
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // A hovered thumbnail leaves its preview player paused on the page while the watch player
  // has not started yet, and the preview comes first in document order.
  it("answers from the watch player when a lingering preview holds another video", () => {
    addPlayer({ id: "inline-preview-player", mode: "paused-mode", videoId: "preview123" })
    addPlayer({ id: "movie_player", mode: "unstarted-mode", videoId: "SfcUVFzKRBY" })

    const reply = ask({ type: PLAYER_DATA_REQUEST_TYPE, expectedVideoId: "SfcUVFzKRBY" })

    expect(reply).toMatchObject({ success: true, data: { videoId: "SfcUVFzKRBY" } })
    expect(reply.data.captionTracks).toHaveLength(1)
    expect(reply.data.captionTracks[0].vssId).toBe("a.ja")
  })

  it("still reports a mismatch while no player holds the expected video", () => {
    addPlayer({ id: "inline-preview-player", mode: "paused-mode", videoId: "preview123" })
    addPlayer({ id: "movie_player", mode: "unstarted-mode", videoId: "previous456" })

    const reply = ask({ type: PLAYER_DATA_REQUEST_TYPE, expectedVideoId: "SfcUVFzKRBY" })

    expect(reply).toMatchObject({ success: false, error: "VIDEO_ID_MISMATCH" })
  })

  // With AdGuard on, a cold load fetches the player response again, and until it lands the
  // playing watch player is on our video while its response still says nothing.
  it("reports a watch player on our video whose response is still on the way as pending", () => {
    addPlayer({ id: "inline-preview-player", mode: "paused-mode", videoId: "preview123" })
    addPlayer({
      id: "movie_player",
      mode: "playing-mode",
      videoId: "SfcUVFzKRBY",
      responsePending: true,
    })

    const reply = ask({ type: PLAYER_DATA_REQUEST_TYPE, expectedVideoId: "SfcUVFzKRBY" })

    expect(reply).toMatchObject({ success: false, error: PLAYER_RESPONSE_PENDING_ERROR })
  })

  it("says whether the video is private, as its player response does", () => {
    addPlayer({ id: "movie_player", mode: "playing-mode", videoId: "SfcUVFzKRBY", isPrivate: true })

    const reply = ask({ type: PLAYER_DATA_REQUEST_TYPE, expectedVideoId: "SfcUVFzKRBY" })

    expect(reply).toMatchObject({ success: true, data: { isPrivate: true, isLiveContent: false } })
  })

  it("reports a public video as not private", () => {
    addPlayer({ id: "movie_player", mode: "playing-mode", videoId: "SfcUVFzKRBY" })

    const reply = ask({ type: PLAYER_DATA_REQUEST_TYPE, expectedVideoId: "SfcUVFzKRBY" })

    expect(reply).toMatchObject({ success: true, data: { isPrivate: false } })
  })

  it("turns on captions in the watch player, not the preview", () => {
    const preview = addPlayer({
      id: "inline-preview-player",
      mode: "paused-mode",
      videoId: "preview123",
      captionsPressed: true,
    })
    const main = addPlayer({ id: "movie_player", mode: "unstarted-mode", videoId: "SfcUVFzKRBY" })

    ask({ type: ENSURE_SUBTITLES_REQUEST_TYPE, videoId: "SfcUVFzKRBY" })

    expect(main.toggleSubtitles).toHaveBeenCalledTimes(1)
    expect(preview.toggleSubtitles).not.toHaveBeenCalled()
  })

  describe("the phone site's player, which has no CC button", () => {
    function phonePlayer() {
      const player = Object.assign(
        addPlayer({ id: "movie_player", mode: "playing-mode", videoId: "SfcUVFzKRBY" }),
        {
          loadModule: vi.fn<(module: string) => void>(),
          getOption: vi.fn<() => unknown>(() => ({})),
        },
      )
      player.querySelector(".ytp-subtitles-button")!.remove()
      return player
    }

    // `toggleSubtitles` would show YouTube's captions to a reader who has them off.
    it("loads the captions' module for its token, and leaves the captions off", () => {
      const player = phonePlayer()

      const reply = ask({ type: ENSURE_SUBTITLES_REQUEST_TYPE, videoId: "SfcUVFzKRBY" })

      expect(player.loadModule).toHaveBeenCalledExactlyOnceWith("captions")
      expect(player.toggleSubtitles).not.toHaveBeenCalled()
      expect(reply).toMatchObject({ turnedOn: false })
    })

    it("says once that a caption track was picked, and nothing when captions go off", () => {
      const player = phonePlayer()
      ask({ type: PLAYER_DATA_REQUEST_TYPE, expectedVideoId: "SfcUVFzKRBY" })
      ask({ type: PLAYER_DATA_REQUEST_TYPE, expectedVideoId: "SfcUVFzKRBY" })
      const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

      player.dispatchEvent(new Event("captionschanged"))
      expect(postMessage).not.toHaveBeenCalled()

      player.getOption.mockReturnValue({ languageCode: "fr" })
      player.dispatchEvent(new Event("captionschanged"))
      expect(postMessage).toHaveBeenCalledExactlyOnceWith(
        { type: CAPTION_TRACK_PICKED_TYPE },
        window.location.origin,
      )
    })
  })

  // Chat's transcript reader turns captions on only to be given them, and off again after.
  describe("captions turned on to read them, and off again", () => {
    const STICKY = "yt-player-sticky-caption"

    /** A watch player whose CC button the player's own toggle presses and releases. */
    function watchPlayer(captionsPressed: boolean) {
      const player = addPlayer({
        id: "movie_player",
        mode: "playing-mode",
        videoId: "SfcUVFzKRBY",
        captionsPressed,
      })
      const button = player.querySelector(".ytp-subtitles-button")!
      player.toggleSubtitles.mockImplementation(() => {
        const on = button.getAttribute("aria-pressed") !== "true"
        button.setAttribute("aria-pressed", String(on))
        // The player remembers the reader's last choice for the next video.
        localStorage.setItem(STICKY, JSON.stringify({ data: String(on) }))
      })
      return { player, button }
    }

    beforeEach(() => {
      localStorage.clear()
    })

    it("says it turned them on, with what the player remembered before", () => {
      watchPlayer(false)
      const reply = ask({ type: ENSURE_SUBTITLES_REQUEST_TYPE, videoId: "SfcUVFzKRBY" })
      expect(reply).toMatchObject({ turnedOn: true, stickyCaptions: null })
    })

    it("says it did not when they were on already", () => {
      const { player } = watchPlayer(true)
      const reply = ask({ type: ENSURE_SUBTITLES_REQUEST_TYPE, videoId: "SfcUVFzKRBY" })
      expect(reply).toMatchObject({ turnedOn: false })
      expect(reply).not.toHaveProperty("stickyCaptions")
      expect(player.toggleSubtitles).not.toHaveBeenCalled()
    })

    it("turns them off and puts back what the player remembered", () => {
      const { player, button } = watchPlayer(false)
      const { stickyCaptions } = ask({
        type: ENSURE_SUBTITLES_REQUEST_TYPE,
        videoId: "SfcUVFzKRBY",
      })
      expect(localStorage.getItem(STICKY)).not.toBeNull()

      ask({ type: TURN_OFF_SUBTITLES_REQUEST_TYPE, videoId: "SfcUVFzKRBY", stickyCaptions })

      expect(button.getAttribute("aria-pressed")).toBe("false")
      expect(player.toggleSubtitles).toHaveBeenCalledTimes(2)
      expect(localStorage.getItem(STICKY)).toBeNull()
    })

    it("puts back a choice the reader had made before", () => {
      localStorage.setItem(STICKY, "earlier")
      watchPlayer(false)
      const { stickyCaptions } = ask({
        type: ENSURE_SUBTITLES_REQUEST_TYPE,
        videoId: "SfcUVFzKRBY",
      })
      ask({ type: TURN_OFF_SUBTITLES_REQUEST_TYPE, videoId: "SfcUVFzKRBY", stickyCaptions })
      expect(localStorage.getItem(STICKY)).toBe("earlier")
    })

    it("leaves captions the reader has off since as they are", () => {
      const { player } = watchPlayer(false)
      ask({ type: TURN_OFF_SUBTITLES_REQUEST_TYPE, videoId: "SfcUVFzKRBY", stickyCaptions: null })
      expect(player.toggleSubtitles).not.toHaveBeenCalled()
    })
  })
})
