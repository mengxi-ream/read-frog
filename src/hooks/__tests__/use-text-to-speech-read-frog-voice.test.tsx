// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { TTSConfig } from "@/types/config/tts"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"

interface ToastOptions {
  description?: string
  actionProps?: { children: string; onClick: () => void }
}

const { sendMessageMock, addToastMock, closeToastMock, ttsWrites } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data?: any) => Promise<any>>(),
  addToastMock: vi.fn<(options: ToastOptions) => string>(),
  closeToastMock: vi.fn<(id: string) => void>(),
  ttsWrites: [] as unknown[],
}))

vi.mock("@/utils/message", () => ({
  sendMessage: (type: string, data?: any) => sendMessageMock(type, data),
}))
vi.mock("@/utils/content/language", () => ({
  detectLanguage: async () => "eng",
}))
vi.mock("@/utils/analytics", () => ({
  createFeatureUsageContext: () => ({}),
  trackFeatureUsed: vi.fn<() => Promise<void>>(async () => {}),
}))
vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: addToastMock, close: closeToastMock },
}))
vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  return {
    configFieldsAtomMap: {
      languageDetection: atom({ mode: "basic" }),
      tts: atom(null, (_get, _set, value: unknown) => {
        ttsWrites.push(value)
      }),
    },
  }
})

const { useTextToSpeech } = await import("../use-text-to-speech")

const ttsConfig = {
  defaultVoice: "en-US-DavisNeural",
  languageVoices: {},
  rate: 0,
  pitch: 0,
  volume: 0,
  useReadFrogVoice: false,
} as unknown as TTSConfig

const EDGE_FAILURE = {
  ok: false,
  error: { code: "CIRCUIT_OPEN", message: "Edge TTS service is temporarily unavailable" },
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <Provider store={createStore()}>{children}</Provider>
    </QueryClientProvider>
  )
}

function synthesizeCalls() {
  return sendMessageMock.mock.calls.filter(([type]) => type === "ttsSynthesize").map(([, d]) => d)
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  ttsWrites.length = 0
})

describe("useTextToSpeech and the Read Frog voice", () => {
  it("asks for the Read Frog voice when the setting is on", async () => {
    sendMessageMock.mockImplementation(async (type) =>
      type === "ttsSynthesize"
        ? { ok: true, audioBase64: "AAA", contentType: "audio/mpeg" }
        : { ok: true },
    )
    const { result } = renderHook(() => useTextToSpeech(), { wrapper })

    await act(async () => {
      await result.current.play("Hello", { ...ttsConfig, useReadFrogVoice: true })
    })

    expect(synthesizeCalls()).toEqual([expect.objectContaining({ useReadFrogVoice: true })])
  })

  it("keeps the toast as it was when the account can't switch", async () => {
    sendMessageMock.mockImplementation(async (type) =>
      type === "ttsSynthesize" ? EDGE_FAILURE : { ok: true },
    )
    const { result } = renderHook(() => useTextToSpeech(), { wrapper })

    await act(async () => {
      await result.current.play("Hello", ttsConfig).catch(() => {})
    })

    expect(addToastMock).toHaveBeenCalledOnce()
    expect(addToastMock.mock.calls[0]![0].actionProps).toBeUndefined()
  })

  it("offers the Read Frog voice, turns it on and reads the text again", async () => {
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type !== "ttsSynthesize") return { ok: true }
      return data.useReadFrogVoice
        ? { ok: true, audioBase64: "AAA", contentType: "audio/mpeg" }
        : { ...EDGE_FAILURE, canSwitchToReadFrogVoice: true }
    })
    const { result } = renderHook(() => useTextToSpeech(), { wrapper })

    await act(async () => {
      await result.current.play("Hello", ttsConfig).catch(() => {})
    })
    const action = addToastMock.mock.calls[0]![0].actionProps
    expect(action?.children).toBe("speak.useReadFrogVoice")

    act(() => action!.onClick())

    expect(closeToastMock).toHaveBeenCalledOnce()
    expect(ttsWrites).toEqual([{ useReadFrogVoice: true }])
    await waitFor(() =>
      expect(sendMessageMock).toHaveBeenCalledWith(
        "ttsPlaybackStart",
        expect.objectContaining({ audioBase64: "AAA" }),
      ),
    )
    expect(synthesizeCalls()).toEqual([
      expect.objectContaining({ text: "Hello", useReadFrogVoice: false }),
      expect.objectContaining({ text: "Hello", useReadFrogVoice: true }),
    ])
  })

  it("turns the voice on without reading again where the caller asks so", async () => {
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type !== "ttsSynthesize") return { ok: true }
      return data.useReadFrogVoice
        ? { ok: true, audioBase64: "AAA", contentType: "audio/mpeg" }
        : { ...EDGE_FAILURE, canSwitchToReadFrogVoice: true }
    })
    const { result } = renderHook(() => useTextToSpeech(), { wrapper })
    await act(async () => {
      await result.current.play("Hello", ttsConfig, { readAgainOnSwitch: false }).catch(() => {})
    })

    act(() => addToastMock.mock.calls[0]![0].actionProps!.onClick())
    await act(async () => {
      await Promise.resolve()
    })

    expect(ttsWrites).toEqual([{ useReadFrogVoice: true }])
    expect(synthesizeCalls()).toHaveLength(1)
  })

  // The toast's owner (a popover, a layout card) can close while the replay
  // plays; with it goes the only control that could stop it.
  it("stops the replay when the component that owns it unmounts", async () => {
    const started: string[] = []
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type === "ttsPlaybackStart") {
        started.push(data.requestId)
        // Still playing when the owner unmounts.
        return new Promise(() => {})
      }
      if (type !== "ttsSynthesize") return { ok: true }
      return data.useReadFrogVoice
        ? { ok: true, audioBase64: "AAA", contentType: "audio/mpeg" }
        : { ...EDGE_FAILURE, canSwitchToReadFrogVoice: true }
    })
    const { result, unmount } = renderHook(() => useTextToSpeech(), { wrapper })
    await act(async () => {
      await result.current.play("Hello", ttsConfig).catch(() => {})
    })
    act(() => addToastMock.mock.calls[0]![0].actionProps!.onClick())
    await waitFor(() => expect(started).toHaveLength(1))

    unmount()

    expect(sendMessageMock).toHaveBeenCalledWith("ttsPlaybackStop", { requestId: started[0] })
  })

  // The popover closed with Escape or its X before the toast was pressed.
  it("turns the voice on without reading again once the owner is gone", async () => {
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type !== "ttsSynthesize") return { ok: true }
      return data.useReadFrogVoice
        ? { ok: true, audioBase64: "AAA", contentType: "audio/mpeg" }
        : { ...EDGE_FAILURE, canSwitchToReadFrogVoice: true }
    })
    const { result, unmount } = renderHook(() => useTextToSpeech(), { wrapper })
    await act(async () => {
      await result.current.play("Hello", ttsConfig).catch(() => {})
    })
    const action = addToastMock.mock.calls[0]![0].actionProps!

    unmount()
    act(() => action.onClick())
    await act(async () => {
      await Promise.resolve()
    })

    expect(ttsWrites).toEqual([{ useReadFrogVoice: true }])
    expect(synthesizeCalls()).toHaveLength(1)
  })

  it("lets a run its owner started play on after it unmounts, as before", async () => {
    const started: string[] = []
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type === "ttsPlaybackStart") {
        started.push(data.requestId)
        return new Promise(() => {})
      }
      return type === "ttsSynthesize"
        ? { ok: true, audioBase64: "AAA", contentType: "audio/mpeg" }
        : { ok: true }
    })
    const { result, unmount } = renderHook(() => useTextToSpeech(), { wrapper })
    act(() => {
      void result.current.play("Hello", ttsConfig)
    })
    await waitFor(() => expect(started).toHaveLength(1))

    unmount()

    expect(sendMessageMock).not.toHaveBeenCalledWith("ttsPlaybackStop", expect.anything())
  })

  it("explains a Read Frog voice failure in words", async () => {
    sendMessageMock.mockImplementation(async (type) =>
      type === "ttsSynthesize"
        ? {
            ok: false,
            error: { code: "READ_FROG_SPEECH_DAILY_LIMIT_REACHED", message: "limit" },
          }
        : { ok: true },
    )
    const { result } = renderHook(() => useTextToSpeech(), { wrapper })

    await act(async () => {
      await result.current.play("Hello", { ...ttsConfig, useReadFrogVoice: true }).catch(() => {})
    })

    expect(addToastMock.mock.calls[0]![0].description).toBe("speak.readFrogVoiceDailyLimit")
  })
})
