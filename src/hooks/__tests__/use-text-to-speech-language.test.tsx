// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { TTSConfig } from "@/types/config/tts"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { detectLanguageMock, sendMessageMock, trackFeatureUsedMock } = vi.hoisted(() => ({
  detectLanguageMock: vi.fn<(text: string) => Promise<string | null>>(),
  sendMessageMock: vi.fn<(type: string, data?: any) => Promise<any>>(),
  trackFeatureUsedMock: vi.fn<(properties: Record<string, unknown>) => Promise<void>>(
    async () => {},
  ),
}))

vi.mock("@/utils/message", () => ({
  sendMessage: (type: string, data?: any) => sendMessageMock(type, data),
}))
vi.mock("@/utils/content/language", () => ({
  detectLanguage: (text: string) => detectLanguageMock(text),
}))
vi.mock("@/utils/analytics", () => ({
  createFeatureUsageContext: () => ({ feature: "text_to_speech" }),
  trackFeatureUsed: (properties: Record<string, unknown>) => trackFeatureUsedMock(properties),
}))
vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: vi.fn<(options: unknown) => void>(), close: vi.fn<() => void>() },
}))

const { useTextToSpeech } = await import("../use-text-to-speech")

const ttsConfig = {
  defaultVoice: "en-US-DavisNeural",
  languageVoices: { nl: "nl-NL-MaartenNeural", en: "en-US-AvaNeural" },
  rate: 0,
  pitch: 0,
  volume: 0,
  useReadFrogVoice: false,
} as unknown as TTSConfig

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <Provider store={createStore()}>{children}</Provider>
    </QueryClientProvider>
  )
}

async function play(
  text: string,
  options?: Parameters<ReturnType<typeof useTextToSpeech>["play"]>[2],
) {
  const { result } = renderHook(() => useTextToSpeech(), { wrapper })
  await act(async () => {
    await result.current.play(text, ttsConfig, options).catch(() => {})
  })
}

function synthesizedVoice() {
  return sendMessageMock.mock.calls.find(([type]) => type === "ttsSynthesize")?.[1]?.voice
}

function trackedUse() {
  return trackFeatureUsedMock.mock.lastCall?.[0]
}

beforeEach(() => {
  sendMessageMock.mockImplementation(async (type) => {
    if (type === "ttsSynthesize")
      return { ok: true, audioBase64: "AAAA", contentType: "audio/mpeg" }
    if (type === "ttsPlaybackStart") return { ok: true }
    return undefined
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("useTextToSpeech languages", () => {
  it("reads in the language it is given, in that language's voice, and reports where it came from", async () => {
    await play("gezellig", { language: { language: "nl", source: "picked" } })

    expect(detectLanguageMock).not.toHaveBeenCalled()
    expect(synthesizedVoice()).toBe("nl-NL-MaartenNeural")
    expect(trackedUse()).toMatchObject({
      feature: "text_to_speech",
      outcome: "success",
      language_source: "picked",
      speech_language: "nl",
    })
  })

  it("works the language out when the reading starts, when given a way to", async () => {
    await play("Collection", { language: async () => ({ language: "en", source: "context" }) })

    expect(synthesizedVoice()).toBe("en-US-AvaNeural")
    expect(trackedUse()).toMatchObject({ language_source: "context", speech_language: "en" })
  })

  it("reports a reading left to the default voice without a language", async () => {
    await play("gezellig", { language: { language: null, source: "fallback" } })

    expect(synthesizedVoice()).toBe("en-US-DavisNeural")
    expect(trackedUse()).toMatchObject({ outcome: "success", language_source: "fallback" })
    expect(trackedUse()).not.toHaveProperty("speech_language")
  })

  it("detects the language when given none, and reports it on a failure too", async () => {
    detectLanguageMock.mockResolvedValue("nl")
    sendMessageMock.mockImplementation(async (type) => {
      if (type === "ttsSynthesize") {
        return { ok: false, error: { code: "NETWORK_ERROR", message: "Network error" } }
      }
      return undefined
    })

    await play("Het café is erg gezellig in de winter.")

    expect(trackedUse()).toMatchObject({
      outcome: "failure",
      language_source: "detected",
      speech_language: "nl",
    })
  })

  it("reports no language for a voice sample, which names its voice", async () => {
    await play("Hello", { forcedVoice: "en-GB-SoniaNeural" })

    expect(synthesizedVoice()).toBe("en-GB-SoniaNeural")
    expect(trackedUse()).not.toHaveProperty("language_source")
  })
})
