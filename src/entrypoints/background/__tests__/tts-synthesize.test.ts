import type { TTSSynthesizeRequest } from "@/types/tts-synthesize"
import { ORPCError } from "@orpc/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  isEdgeTTSCircuitOpen,
  resetEdgeTTSCircuitBreaker,
} from "@/utils/server/edge-tts/circuit-breaker"
import { EDGE_TTS_CIRCUIT_FAILURE_THRESHOLD } from "@/utils/server/edge-tts/constants"
import { clearEdgeTTSTokenCache } from "@/utils/server/edge-tts/endpoint"

const billingStatusMock = vi.fn<() => Promise<{ plan: string }>>()
const speechSynthesizeMock =
  vi.fn<(input: { text: string; voice?: string }) => Promise<{ url: string; expiresAt: Date }>>()

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: {
    billing: { status: () => billingStatusMock() },
    speech: {
      synthesize: (input: { text: string; voice?: string }) => speechSynthesizeMock(input),
    },
  },
}))

const { clearTTSPlanCache, synthesizeReadAloud } = await import("../tts-synthesize")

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

    it("asks for the plan once while a paid answer is fresh", async () => {
      billingStatusMock.mockResolvedValue({ plan: "pro" })

      await read({ useReadFrogVoice: true, text: "One." })
      await read({ useReadFrogVoice: true, text: "Two." })

      expect(billingStatusMock).toHaveBeenCalledOnce()
    })

    it("asks a free account again, so an upgrade counts at once", async () => {
      billingStatusMock
        .mockResolvedValueOnce({ plan: "free" })
        .mockResolvedValueOnce({ plan: "pro" })

      await read({ useReadFrogVoice: true, text: "One." })
      await read({ useReadFrogVoice: true, text: "Two." })

      expect(speechSynthesizeMock).toHaveBeenCalledExactlyOnceWith({ text: "Two.", voice: VOICE })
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
