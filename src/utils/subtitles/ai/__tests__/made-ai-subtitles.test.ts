import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { loadMadeAiSubtitles, rememberMadeAiSubtitles } from "../made-ai-subtitles"

const mocks = vi.hoisted(() => ({
  getSubtitles: vi.fn<(input: { id: string; durationSec: number }) => Promise<unknown>>(),
}))
vi.mock("@/utils/orpc/client", () => ({
  orpcClient: { videoTranscript: { getSubtitles: mocks.getSubtitles } },
}))

const FROG = { url: "https://www.youtube.com/watch?v=Xa_LoLWjprQ", durationSec: 60 }
// The same number names an X video and a Bilibili part.
const SAME_ID = "1200"
const ON_X = { url: "https://x.com/frog/status/77", mediaId: SAME_ID, durationSec: 60 }
const ON_BILIBILI = {
  url: "https://www.bilibili.com/video/BV1xx411c7mD/?p=1",
  mediaId: SAME_ID,
  durationSec: 60,
}

/** Which transcription is read for a video, or null when none is. */
async function readFor(video: typeof FROG) {
  mocks.getSubtitles.mockClear()
  await loadMadeAiSubtitles(video)
  return mocks.getSubtitles.mock.calls[0]?.[0].id ?? null
}

describe("made AI subtitles", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    mocks.getSubtitles.mockReset().mockResolvedValue({
      detectedLanguage: null,
      segments: [{ start: 0.1234, end: 2, text: "Ribbit." }],
    })
  })

  it("asks the server nothing for a video that had none", async () => {
    await expect(loadMadeAiSubtitles(FROG)).resolves.toBeNull()
    expect(mocks.getSubtitles).not.toHaveBeenCalled()
  })

  it("reads a video's again, from any address of it", async () => {
    await rememberMadeAiSubtitles(FROG, "frog-1")
    await expect(
      loadMadeAiSubtitles({ ...FROG, url: "https://youtu.be/Xa_LoLWjprQ?t=30" }),
    ).resolves.toEqual({
      segments: [{ text: "Ribbit.", start: 123, end: 2000 }],
      detectedLanguage: "",
    })
    expect(mocks.getSubtitles).toHaveBeenCalledWith({ id: "frog-1", durationSec: 60 })
  })

  it("keeps the latest transcription of a video", async () => {
    await rememberMadeAiSubtitles(FROG, "frog-1")
    await rememberMadeAiSubtitles(FROG, "frog-2")
    await expect(readFor(FROG)).resolves.toBe("frog-2")
  })

  it("keeps videos of two sites with one id apart", async () => {
    await rememberMadeAiSubtitles(ON_X, "on-x")
    await expect(readFor(ON_BILIBILI)).resolves.toBeNull()
    await rememberMadeAiSubtitles(ON_BILIBILI, "on-bilibili")
    await expect(readFor(ON_X)).resolves.toBe("on-x")
    await expect(readFor(ON_BILIBILI)).resolves.toBe("on-bilibili")
  })

  it("lets go of the oldest once it holds many", async () => {
    const onX = (id: number) => ({ ...ON_X, mediaId: String(id) })
    for (let id = 1; id <= 501; id++) await rememberMadeAiSubtitles(onX(id), `made-${id}`)
    await expect(readFor(onX(1))).resolves.toBeNull()
    await expect(readFor(onX(2))).resolves.toBe("made-2")
    await expect(readFor(onX(501))).resolves.toBe("made-501")
  })

  it("starts over from a stored list it cannot read", async () => {
    await storage.setItem("local:madeAiSubtitles", { frog: true })
    await expect(readFor(FROG)).resolves.toBeNull()
    await rememberMadeAiSubtitles(FROG, "frog-1")
    await expect(readFor(FROG)).resolves.toBe("frog-1")
  })
})
