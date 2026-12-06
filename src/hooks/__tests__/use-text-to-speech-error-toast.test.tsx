// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { TTSConfig } from "@/types/config/tts"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { toastManager, ToastProvider } from "@/components/ui/base-ui/toast"

// The real ToastProvider: what this guards is how Base UI merges a toast added
// under an id that is still on screen.

const { sendMessageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data?: any) => Promise<any>>(),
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
vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  return {
    configFieldsAtomMap: {
      languageDetection: atom({ mode: "basic" }),
      tts: atom(null, () => {}),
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

let shadowHost: HTMLDivElement | null = null

function renderToasts() {
  shadowHost = document.createElement("div")
  document.body.append(shadowHost)
  const shadowRoot = shadowHost.attachShadow({ mode: "open" })
  render(<ToastProvider portalProps={{ container: shadowRoot }} />)
  return shadowRoot
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <Provider store={createStore()}>{children}</Provider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  act(() => toastManager.close())
  cleanup()
  shadowHost?.remove()
  shadowHost = null
  vi.clearAllMocks()
})

describe("useTextToSpeech error toast", () => {
  it("drops an earlier error's Read Frog voice button when the next error has none", async () => {
    const toasts = renderToasts()
    sendMessageMock.mockImplementation(async (type, data) => {
      if (type !== "ttsSynthesize") return { ok: true }
      return data.text === "A"
        ? {
            ok: false,
            error: { code: "CIRCUIT_OPEN", message: "Edge TTS is unavailable" },
            canSwitchToReadFrogVoice: true,
          }
        : { ok: false, error: { code: "NETWORK_ERROR", message: "Network error" } }
    })
    const { result } = renderHook(() => useTextToSpeech(), { wrapper })
    const switchButton = () =>
      [...toasts.querySelectorAll("button")].find(
        (button) => button.textContent === "speak.useReadFrogVoice",
      )

    await act(async () => {
      await result.current.play("A", ttsConfig).catch(() => {})
    })
    await waitFor(() => expect(switchButton()).toBeDefined())

    await act(async () => {
      await result.current.play("B", ttsConfig).catch(() => {})
    })

    await waitFor(() => expect(toasts.textContent).toContain("check your network"))
    expect(switchButton()).toBeUndefined()
  })
})
