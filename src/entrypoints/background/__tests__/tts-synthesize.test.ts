import type { TTSSynthesizeRequest } from "@/types/tts-synthesize"
import { ORPCError } from "@orpc/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  isEdgeTTSCircuitOpen,
  resetEdgeTTSCircuitBreaker,
} from "@/utils/server/edge-tts/circuit-breaker"
import { EDGE_TTS_CIRCUIT_FAILURE_THRESHOLD } from "@/utils/server/edge-tts/constants"
import { clearEdgeTTSTokenCache } from "@/utils/server/edge-tts/endpoint"

const billingStatusMock = vi.fn<(signal?: AbortSignal) => Promise<{ plan: string }>>()
const speechSynthesizeMock =
  vi.fn<
    (input: {
      text: string
      voice?: string
      rate?: number
      pitch?: number
      volume?: number
    }) => Promise<{ url: string; expiresAt: Date }>
  >()

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: {
    billing: {
      status: (_input: unknown, options?: { signal?: AbortSignal }) =>
        billingStatusMock(options?.signal),
    },
    speech: {
      synthesize: (input: { text: string; voice?: string; rate?: number }) =>
        speechSynthesizeMock(input),
    },
  },
}))

const { clearTTSPlanCache, synthesizeReadAloud, toSpeechProsody } =
  await import("../tts-synthesize")

const EDGE_AUDIO = new Uint8Array([1, 2, 3])
const VOICE = "en-US-AndrewMultilingualNeural"

let edgeSynthStatus = 200
/** The audio of each piece the speech API read, by its link. */
const speechAudioByUrl = new Map<string, Uint8Array<ArrayBuffer>>()
let microsoftRequests = 0

function fakeFetch(input: string | URL | Request): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input)
  if (url.startsWith("https://dev.microsofttranslator.com/")) {
    microsoftRequests++
    return Promise.resolve(Response.json({ t: "edge-token", r: "westus" }))
  }
  if (url.startsWith("https://westus.tts.speech.microsoft.com/")) {
    microsoftRequests++
    return Promise.resolve(
      edgeSynthStatus === 200
        ? new Response(EDGE_AUDIO, { headers: { "content-type": "audio/mpeg" } })
        : new Response("bad request", { status: edgeSynthStatus }),
    )
  }
  const audio = speechAudioByUrl.get(url)
  if (audio) return Promise.resolve(new Response(audio))
  return Promise.resolve(new Response("not found", { status: 404 }))
}

function bytes(audio: ArrayBuffer | undefined): number[] {
  return [...new Uint8Array(audio ?? new ArrayBuffer(0))]
}

function read(overrides: Partial<TTSSynthesizeRequest> = {}) {
  return synthesizeReadAloud({
    text: "Hello there.",
    voice: VOICE,
    useReadFrogVoice: false,
    ...overrides,
  })
}

describe("synthesizeReadAloud", () => {
  beforeEach(() => {
    resetEdgeTTSCircuitBreaker()
    clearEdgeTTSTokenCache()
    clearTTSPlanCache()
    billingStatusMock.mockReset()
    speechSynthesizeMock.mockReset()
    speechAudioByUrl.clear()
    microsoftRequests = 0
    edgeSynthStatus = 200
    vi.stubGlobal("fetch", vi.fn(fakeFetch))

    // Each piece gets its own link to one byte of audio: 100 plus its index.
    speechSynthesizeMock.mockImplementation(async () => {
      const url = `https://bucket.example/speech/${speechAudioByUrl.size}.mp3`
      speechAudioByUrl.set(url, new Uint8Array([100 + speechAudioByUrl.size]))
      return { url, expiresAt: new Date(Date.now() + 60_000) }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe("with the Read Frog voice off", () => {
    it("reads with Edge TTS without asking for the plan", async () => {
      const response = await read()

      expect(response.ok && bytes(response.audio)).toEqual([1, 2, 3])
      expect(billingStatusMock).not.toHaveBeenCalled()
      expect(speechSynthesizeMock).not.toHaveBeenCalled()
    })

    for (const plan of ["pro", "ultra"]) {
      it(`offers the Read Frog voice when Edge TTS fails for a ${plan} account`, async () => {
        edgeSynthStatus = 400
        billingStatusMock.mockResolvedValue({ plan })

        const response = await read()

        expect(response).toMatchObject({
          ok: false,
          error: { code: "SYNTH_REQUEST_FAILED" },
          canSwitchToReadFrogVoice: true,
        })
        expect(speechSynthesizeMock).not.toHaveBeenCalled()
      })
    }

    it("offers it while the circuit breaker is open, without asking Microsoft", async () => {
      edgeSynthStatus = 400
      billingStatusMock.mockResolvedValue({ plan: "pro" })
      for (let attempt = 0; attempt < EDGE_TTS_CIRCUIT_FAILURE_THRESHOLD; attempt++) {
        await read()
      }
      expect(isEdgeTTSCircuitOpen()).toBe(true)
      const requestsBefore = microsoftRequests

      const response = await read()

      expect(response).toMatchObject({
        ok: false,
        error: { code: "CIRCUIT_OPEN" },
        canSwitchToReadFrogVoice: true,
      })
      expect(microsoftRequests).toBe(requestsBefore)
    })

    it("keeps the Edge TTS error as it was for a free account", async () => {
      edgeSynthStatus = 400
      billingStatusMock.mockResolvedValue({ plan: "free" })

      const response = await read()

      expect(response).toEqual({
        ok: false,
        error: expect.objectContaining({ code: "SYNTH_REQUEST_FAILED" }),
      })
    })

    it("keeps the Edge TTS error as it was when signed out", async () => {
      edgeSynthStatus = 400
      billingStatusMock.mockRejectedValue(new ORPCError("UNAUTHORIZED", { status: 401 }))

      const response = await read()

      expect(response).toEqual({
        ok: false,
        error: expect.objectContaining({ code: "SYNTH_REQUEST_FAILED" }),
      })
    })

    it("offers nothing when the text itself is at fault", async () => {
      billingStatusMock.mockResolvedValue({ plan: "pro" })

      const response = await read({ text: "   " })

      expect(response).toEqual({
        ok: false,
        error: expect.objectContaining({ code: "INVALID_TEXT" }),
      })
      expect(billingStatusMock).not.toHaveBeenCalled()
    })
  })

  describe("with the Read Frog voice on", () => {
    for (const plan of ["pro", "ultra"]) {
      it(`reads with Read Frog speech in the same voice for a ${plan} account`, async () => {
        billingStatusMock.mockResolvedValue({ plan })

        const response = await read({ useReadFrogVoice: true })

        expect(response).toMatchObject({ ok: true, contentType: "audio/mpeg" })
        expect(response.ok && bytes(response.audio)).toEqual([100])
        expect(speechSynthesizeMock).toHaveBeenCalledExactlyOnceWith({
          text: "Hello there.",
          voice: VOICE,
        })
        expect(microsoftRequests).toBe(0)
      })
    }

    it("reads with Edge TTS once the account is on Free", async () => {
      billingStatusMock.mockResolvedValue({ plan: "free" })

      const response = await read({ useReadFrogVoice: true })

      expect(response.ok && bytes(response.audio)).toEqual([1, 2, 3])
      expect(speechSynthesizeMock).not.toHaveBeenCalled()
    })

    it("reads with Edge TTS when signed out", async () => {
      billingStatusMock.mockRejectedValue(new ORPCError("UNAUTHORIZED", { status: 401 }))

      const response = await read({ useReadFrogVoice: true })

      expect(response.ok && bytes(response.audio)).toEqual([1, 2, 3])
      expect(speechSynthesizeMock).not.toHaveBeenCalled()
    })

    for (const plan of ["pro", "free"]) {
      it(`asks for a ${plan} plan once while the answer is fresh`, async () => {
        billingStatusMock.mockResolvedValue({ plan })

        await read({ useReadFrogVoice: true, text: "One." })
        await read({ useReadFrogVoice: true, text: "Two." })

        expect(billingStatusMock).toHaveBeenCalledOnce()
      })
    }

    it("asks again once the answer is a minute old, so an upgrade counts", async () => {
      const start = Date.now()
      const now = vi.spyOn(Date, "now").mockReturnValue(start)
      billingStatusMock
        .mockResolvedValueOnce({ plan: "free" })
        .mockResolvedValueOnce({ plan: "pro" })

      await read({ useReadFrogVoice: true, text: "One." })
      now.mockReturnValue(start + 60_001)
      await read({ useReadFrogVoice: true, text: "Two." })

      expect(speechSynthesizeMock).toHaveBeenCalledExactlyOnceWith({ text: "Two.", voice: VOICE })
      now.mockRestore()
    })

    it("reads with Edge TTS when the plan can't be read within 3 seconds", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      try {
        billingStatusMock.mockImplementation(
          (signal) =>
            new Promise((_resolve, reject) => {
              signal?.addEventListener("abort", () => reject(new Error("aborted")))
            }),
        )

        const reading = read({ useReadFrogVoice: true })
        await vi.advanceTimersByTimeAsync(3_000)
        const response = await reading

        expect(response.ok && bytes(response.audio)).toEqual([1, 2, 3])
        expect(speechSynthesizeMock).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it("asks again soon after a lookup that failed, which says nothing of the plan", async () => {
      const start = Date.now()
      const now = vi.spyOn(Date, "now").mockReturnValue(start)
      billingStatusMock
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue({ plan: "pro" })

      const first = await read({ useReadFrogVoice: true, text: "One." })
      now.mockReturnValue(start + 5_000)
      await read({ useReadFrogVoice: true, text: "Two." })
      now.mockReturnValue(start + 10_001)
      await read({ useReadFrogVoice: true, text: "Three." })

      // Edge TTS for the first ten seconds, then the voice the plan pays for.
      expect(first.ok && bytes(first.audio)).toEqual([1, 2, 3])
      expect(billingStatusMock).toHaveBeenCalledTimes(2)
      expect(speechSynthesizeMock).toHaveBeenCalledExactlyOnceWith({ text: "Three.", voice: VOICE })
      now.mockRestore()
    })

    it("keeps a signed-out answer for the minute", async () => {
      const start = Date.now()
      const now = vi.spyOn(Date, "now").mockReturnValue(start)
      billingStatusMock.mockRejectedValue(new ORPCError("UNAUTHORIZED", { status: 401 }))

      await read({ useReadFrogVoice: true, text: "One." })
      now.mockReturnValue(start + 30_000)
      await read({ useReadFrogVoice: true, text: "Two." })

      expect(billingStatusMock).toHaveBeenCalledOnce()
      now.mockRestore()
    })

    it("reads at the extension's speed, within the speech API's range", async () => {
      billingStatusMock.mockResolvedValue({ plan: "pro" })

      await read({ useReadFrogVoice: true, text: "Fast.", rate: "+20%" })
      await read({ useReadFrogVoice: true, text: "Slow.", rate: "-80%" })

      expect(speechSynthesizeMock.mock.calls.map(([input]) => input)).toEqual([
        { text: "Fast.", voice: VOICE, rate: 20 },
        { text: "Slow.", voice: VOICE, rate: -50 },
      ])
    })

    it("reads at the extension's pitch and volume", async () => {
      billingStatusMock.mockResolvedValue({ plan: "pro" })

      await read({
        useReadFrogVoice: true,
        text: "Hello.",
        rate: "+0%",
        pitch: "-20Hz",
        volume: "+40%",
      })

      expect(speechSynthesizeMock).toHaveBeenCalledExactlyOnceWith({
        text: "Hello.",
        voice: VOICE,
        rate: 0,
        pitch: -20,
        volume: 40,
      })
    })

    it("splits CJK text by characters, at the end of a sentence", async () => {
      billingStatusMock.mockResolvedValue({ plan: "pro" })
      // 594 characters, 1782 UTF-8 bytes: one chunk of the toolbar's reading.
      const text = "人工智能技术正在改变我们阅读外语文章的方式。".repeat(27)

      await read({ useReadFrogVoice: true, text })

      const pieces = speechSynthesizeMock.mock.calls.map(([input]) => input.text)
      expect(pieces).toHaveLength(2)
      expect(pieces[0]!.endsWith("。")).toBe(true)
      expect(pieces.join("")).toBe(text)
    })

    it("splits text longer than the speech API takes and joins the audio in order", async () => {
      billingStatusMock.mockResolvedValue({ plan: "pro" })
      const text = "This sentence is read aloud by the Read Frog voice. ".repeat(30).trim()

      const response = await read({ useReadFrogVoice: true, text })

      const pieces = speechSynthesizeMock.mock.calls.map(([input]) => input.text)
      expect(pieces.length).toBeGreaterThan(1)
      for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(500)
      expect(pieces.join(" ")).toBe(text)
      expect(response.ok && bytes(response.audio)).toEqual(pieces.map((_, index) => 100 + index))
    })

    it("leaves out a voice name the speech API would refuse", async () => {
      billingStatusMock.mockResolvedValue({ plan: "pro" })

      const response = await read({ useReadFrogVoice: true, voice: "en-US-Harper:MAI-Voice-2" })

      expect(response.ok).toBe(true)
      expect(speechSynthesizeMock).toHaveBeenCalledExactlyOnceWith({ text: "Hello there." })
    })

    it("says when the day's Read Frog voice limit is reached", async () => {
      billingStatusMock.mockResolvedValue({ plan: "pro" })
      speechSynthesizeMock.mockRejectedValue(
        new ORPCError("SPEECH_DAILY_LIMIT_REACHED", { status: 429 }),
      )

      const response = await read({ useReadFrogVoice: true })

      expect(response).toMatchObject({
        ok: false,
        error: { code: "READ_FROG_SPEECH_DAILY_LIMIT_REACHED" },
      })
      expect(microsoftRequests).toBe(0)
    })

    it("fails without falling back to Edge TTS when the audio can't be downloaded", async () => {
      billingStatusMock.mockResolvedValue({ plan: "pro" })
      speechSynthesizeMock.mockResolvedValue({
        url: "https://bucket.example/missing.mp3",
        expiresAt: new Date(),
      })

      const response = await read({ useReadFrogVoice: true })

      expect(response).toMatchObject({ ok: false, error: { code: "READ_FROG_SPEECH_FAILED" } })
      expect(microsoftRequests).toBe(0)
    })
  })
})

describe("toSpeechProsody", () => {
  const rateOf = (rate: string) => toSpeechProsody({ rate }).rate

  it("clamps the extension's speed, -100..100, to the speech API's -50..100", () => {
    expect(rateOf("+0%")).toBe(0)
    expect(rateOf("+35%")).toBe(35)
    expect(rateOf("+100%")).toBe(100)
    expect(rateOf("-50%")).toBe(-50)
    expect(rateOf("-100%")).toBe(-50)
  })

  it("passes pitch and volume across their whole -100..100 range", () => {
    expect(toSpeechProsody({ pitch: "-100Hz", volume: "+100%" })).toEqual({
      pitch: -100,
      volume: 100,
    })
    expect(toSpeechProsody({ pitch: "+100Hz", volume: "-100%" })).toEqual({
      pitch: 100,
      volume: -100,
    })
  })

  it("leaves out a value it can't read, for the API's default", () => {
    expect(toSpeechProsody({})).toEqual({})
    expect(toSpeechProsody({ rate: "fast", pitch: "high", volume: "+10%" })).toEqual({
      volume: 10,
    })
  })
})
