// @vitest-environment jsdom
import type { ReactElement } from "react"
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { CopyButton } from "../copy-button"
import { SpeakButton } from "../speak-button"

const { ttsPlayMock } = vi.hoisted(() => ({
  ttsPlayMock: vi.fn<(...args: any[]) => any>(async () => {}),
}))

vi.mock("@/hooks/use-text-to-speech", () => ({
  useTextToSpeech: () => ({
    play: ttsPlayMock,
    stop: vi.fn<(...args: any[]) => any>(),
    isFetching: false,
    isPlaying: false,
  }),
}))

describe("selection action tooltips", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    document.body.innerHTML = ""
  })

  function renderWithProviders(ui: ReactElement) {
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)

    return render(
      <Provider store={store}>
        <TooltipProvider>{ui}</TooltipProvider>
      </Provider>,
    )
  }

  it("reads in the text's language when the caller knows it", () => {
    const { container } = renderWithProviders(<SpeakButton text="Bom dia" language="pt-PT" />)
    fireEvent.click(container.querySelector("[data-slot='tooltip-trigger']")!)

    expect(ttsPlayMock).toHaveBeenLastCalledWith("Bom dia", DEFAULT_CONFIG.tts, {
      language: { language: "pt-PT", source: "context" },
    })
  })

  it("closes the copy tooltip after hover leave", async () => {
    const { container } = renderWithProviders(<CopyButton text="Copied text" />)
    const trigger = container.querySelector("[data-slot='tooltip-trigger']")

    expect(trigger).toBeTruthy()

    fireEvent.mouseEnter(trigger!)
    fireEvent.focus(trigger!)

    await waitFor(() => {
      expect(document.querySelector("[data-slot='tooltip-content']")).toBeTruthy()
    })

    fireEvent.mouseLeave(trigger!)
    fireEvent.blur(trigger!)

    await waitFor(() => {
      expect(document.querySelector("[data-slot='tooltip-content']")).toBeNull()
    })
  })
})
