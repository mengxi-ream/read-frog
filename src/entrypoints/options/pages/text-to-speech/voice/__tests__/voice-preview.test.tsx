// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_TTS_CONFIG } from "@/utils/constants/tts"
import { TTSVoiceCombobox } from "../voice-combobox"

const { speech } = vi.hoisted(() => ({
  speech: {
    play: vi.fn<(text: string, config: unknown, options: unknown) => Promise<void>>(),
    stop: vi.fn<() => void>(),
    isFetching: false,
    isPlaying: false,
    error: null as Error | null,
  },
}))

vi.mock("@/hooks/use-text-to-speech", () => ({ useTextToSpeech: () => ({ ...speech }) }))
vi.mock("jotai", () => ({ useAtomValue: () => DEFAULT_TTS_CONFIG }))
vi.mock("@/utils/atoms/config", () => ({ configFieldsAtomMap: { tts: {} } }))
vi.mock("../voice-preview-sample", () => ({
  getVoicePreviewSample: (voice: string) => `sample for ${voice}`,
}))
// Three voices instead of 631.
vi.mock("@/types/config/tts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/types/config/tts")>()
  const items = ["en-US-AvaNeural", "en-US-AndrewNeural", "en-US-EmmaNeural"].map(
    actual.getEdgeTTSVoiceItem,
  )
  return { ...actual, EDGE_TTS_VOICE_GROUPS: [{ language: "English (United States)", items }] }
})

const onValueChange = vi.fn<(voice: string) => void>()

async function openList() {
  const view = render(
    <TTSVoiceCombobox
      aria-label="Fallback voice"
      value="en-US-AvaNeural"
      onValueChange={onValueChange}
    />,
  )
  fireEvent.click(screen.getByRole("combobox", { name: "Fallback voice" }))
  await screen.findByRole("listbox")
  await waitFor(() => expect(row("en-US-AvaNeural")).toHaveAttribute("data-highlighted"))
  // Focus reaches the search box a frame after the highlight.
  await waitFor(() =>
    expect(screen.getByPlaceholderText("options.tts.voice.selectPlaceholder")).toHaveFocus(),
  )
  return view
}

const row = (voice: string) => screen.getByRole("option", { name: new RegExp(voice) })
const previewButton = (voice: string) => within(row(voice)).getByRole("button")

describe("previewing a voice in the voice list", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    speech.play.mockResolvedValue()
    Object.assign(speech, { isFetching: false, isPlaying: false, error: null })
  })

  it("plays the voice without choosing it, and stops when the list closes", async () => {
    await openList()

    fireEvent.click(previewButton("en-US-EmmaNeural"))

    expect(speech.play).toHaveBeenCalledExactlyOnceWith(
      "sample for en-US-EmmaNeural",
      DEFAULT_TTS_CONFIG,
      expect.objectContaining({ forcedVoice: "en-US-EmmaNeural" }),
    )
    expect(onValueChange).not.toHaveBeenCalled()
    expect(screen.getByRole("listbox")).toBeInTheDocument()
    expect(speech.stop).not.toHaveBeenCalled()

    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull())
    expect(speech.stop).toHaveBeenCalled()
  })

  it("chooses nothing when a press that began elsewhere is released on the button", async () => {
    await openList()

    fireEvent.mouseMove(row("en-US-EmmaNeural"))
    fireEvent.mouseUp(previewButton("en-US-EmmaNeural"), { button: 0 })

    expect(onValueChange).not.toHaveBeenCalled()
    expect(screen.getByRole("listbox")).toBeInTheDocument()
  })

  // The browser clicks the row then: it is what the press and the release have in common.
  it("chooses nothing when a press on the button is released on the rest of its row", async () => {
    await openList()

    fireEvent.pointerDown(previewButton("en-US-EmmaNeural"))
    fireEvent.click(row("en-US-EmmaNeural"), { detail: 1 })

    expect(onValueChange).not.toHaveBeenCalled()
    expect(speech.play).not.toHaveBeenCalled()
    expect(screen.getByRole("listbox")).toBeInTheDocument()
  })

  it("still chooses a voice with a click or Enter after a cancelled press on its button", async () => {
    await openList()

    // Released outside the row, so no click follows.
    fireEvent.pointerDown(previewButton("en-US-AvaNeural"))
    fireEvent.keyDown(document.activeElement!, { key: "Enter" })
    expect(onValueChange).toHaveBeenLastCalledWith("en-US-AvaNeural")

    fireEvent.click(screen.getByRole("combobox", { name: "Fallback voice" }))
    await screen.findByRole("listbox")
    fireEvent.pointerDown(previewButton("en-US-EmmaNeural"))
    fireEvent.pointerDown(row("en-US-EmmaNeural"))
    fireEvent.click(row("en-US-EmmaNeural"), { detail: 1 })
    expect(onValueChange).toHaveBeenLastCalledWith("en-US-EmmaNeural")
  })

  it("keeps Enter pressed on the button from choosing the highlighted voice", async () => {
    await openList()

    act(() => previewButton("en-US-AvaNeural").focus())
    expect(previewButton("en-US-AvaNeural")).toHaveFocus()
    fireEvent.keyDown(previewButton("en-US-AvaNeural"), { key: "Enter" })

    expect(onValueChange).not.toHaveBeenCalled()
    expect(screen.getByRole("listbox")).toBeInTheDocument()
  })

  it("tabs to the highlighted voice's button only, and arrow keys move on to the next one", async () => {
    await openList()
    expect(previewButton("en-US-AvaNeural")).toHaveAttribute("tabindex", "0")
    expect(previewButton("en-US-AndrewNeural")).toHaveAttribute("tabindex", "-1")

    act(() => previewButton("en-US-AvaNeural").focus())
    fireEvent.keyDown(previewButton("en-US-AvaNeural"), { key: "ArrowDown" })

    await waitFor(() => expect(previewButton("en-US-AndrewNeural")).toHaveFocus())
    expect(row("en-US-AndrewNeural")).toHaveAttribute("data-highlighted")
  })

  it("stops at a second press, though the stopped run is still waiting for its audio", async () => {
    await openList()
    speech.isFetching = true
    fireEvent.click(previewButton("en-US-EmmaNeural"))
    expect(previewButton("en-US-EmmaNeural")).toHaveAttribute("aria-busy", "true")

    fireEvent.click(previewButton("en-US-EmmaNeural"))

    expect(speech.stop).toHaveBeenCalledOnce()
    expect(speech.play).toHaveBeenCalledOnce()
    expect(previewButton("en-US-EmmaNeural")).toHaveAttribute("aria-busy", "false")
  })

  it("marks only the voice that failed, and plays it again when pressed", async () => {
    await openList()
    speech.error = new Error("offline")
    fireEvent.click(previewButton("en-US-EmmaNeural"))

    const failed = "options.tts.voice.previewFailed"
    expect(previewButton("en-US-EmmaNeural")).toHaveAccessibleName(failed)
    expect(previewButton("en-US-AvaNeural")).not.toHaveAccessibleName(failed)

    fireEvent.click(previewButton("en-US-EmmaNeural"))
    expect(speech.play).toHaveBeenCalledTimes(2)
  })
})
