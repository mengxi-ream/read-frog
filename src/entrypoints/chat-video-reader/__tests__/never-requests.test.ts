// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://www.youtube.com/watch?v=Xa_LoLWjprQ" }
import { describe, expect, it, vi } from "vitest"
import { PLAYER_DATA_REQUEST_TYPE, PLAYER_DATA_RESPONSE_TYPE } from "@/utils/constants/subtitles"
import { publishPageAiSubtitles } from "@/utils/subtitles/ai/page-ai-subtitles"
import { readVideo } from "../read-video"

// Loading the module that asks the server for AI subtitles, on any site's account, fails this file.
vi.mock("@/utils/subtitles/ai/request-ai-subtitles", () => {
  throw new Error("Chat's reader must not hold the code that starts a paid transcription")
})

const sent = vi.hoisted(() => [] as string[])
vi.mock("@/utils/message", () => ({
  sendMessage: async (name: string) => void sent.push(name),
  onMessage: () => () => {},
}))

/** A watch page whose player says its video has no captions. */
function openVideoWithoutCaptions() {
  document.body.innerHTML = `
    <div id="movie_player" class="html5-video-player"><video class="html5-main-video"></video></div>`
  Object.defineProperty(document.querySelector("video"), "duration", { value: 83 })
  window.addEventListener("message", ({ data }) => {
    if (data?.type !== PLAYER_DATA_REQUEST_TYPE) return
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: {
          type: PLAYER_DATA_RESPONSE_TYPE,
          requestId: data.requestId,
          success: true,
          data: {
            videoId: "Xa_LoLWjprQ",
            captionTracks: [],
            audioCaptionTracks: [],
            defaultCaptionTrackIndex: null,
            isLiveContent: false,
            isPrivate: false,
          },
        },
      }),
    )
  })
}

describe("Chat's video reader", () => {
  it("starts no transcription for a real YouTube page without captions, and says the user can", async () => {
    openVideoWithoutCaptions()
    publishPageAiSubtitles(() => ({ makingFor: null, loaded: null, showing: false }))
    expect(await readVideo()).toMatchObject({ status: "no-captions", aiSubtitles: "in-player" })
    // Every request to the server goes through the background, as a message.
    expect(sent).toEqual([])
  })
})
