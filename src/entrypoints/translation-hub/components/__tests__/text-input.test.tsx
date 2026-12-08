// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  inputTextAtom,
  sourceLangCodeAtom,
  translateRequestAtom,
} from "@/entrypoints/translation-hub/atoms"
import { TextInput } from "@/entrypoints/translation-hub/components/text-input"
import { DEFAULT_CONFIG } from "@/utils/constants/config"

const { playMock, stopMock, speechState } = vi.hoisted(() => ({
  playMock: vi.fn<(text: string, config: object) => Promise<void>>(),
  stopMock: vi.fn<() => void>(),
  speechState: { isFetching: false, isPlaying: false },
}))

vi.mock("@/hooks/use-text-to-speech", () => ({
  useTextToSpeech: () => ({ play: playMock, stop: stopMock, ...speechState }),
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
}))

describe("Translation Hub source speech", () => {
  beforeEach(() => {
    playMock.mockReset().mockResolvedValue(undefined)
    stopMock.mockReset()
    speechState.isFetching = false
    speechState.isPlaying = false
  })

  it("speaks the current source text with the configured TTS settings", () => {
    const store = createStore()
    render(
      <Provider store={store}>
        <TextInput />
      </Provider>,
    )

    const speakButton = screen.getByRole("button", { name: "translationHub.speakSourceText" })
    expect(speakButton).toBeDisabled()

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Hello world" } })
    fireEvent.click(speakButton)

    // With the source language on Auto, the reader finds the text's language.
    expect(playMock).toHaveBeenCalledWith("Hello world", DEFAULT_CONFIG.tts, undefined)
  })

  it("speaks the source text in the source language chosen in the hub", async () => {
    const store = createStore()
    await act(async () => {
      await store.set(sourceLangCodeAtom, "ja")
    })
    store.set(inputTextAtom, "今日は")
    render(
      <Provider store={store}>
        <TextInput />
      </Provider>,
    )

    fireEvent.click(screen.getByRole("button", { name: "translationHub.speakSourceText" }))

    expect(playMock).toHaveBeenCalledWith("今日は", DEFAULT_CONFIG.tts, {
      language: { language: "ja", source: "context" },
    })
  })

  it("finds the text's language when the source language's script can't write it", async () => {
    const store = createStore()
    // As after a swap from the defaults: the old target is now the source.
    await act(async () => {
      await store.set(sourceLangCodeAtom, "zh-Hans")
    })
    store.set(inputTextAtom, "How are you today?")
    render(
      <Provider store={store}>
        <TextInput />
      </Provider>,
    )

    fireEvent.click(screen.getByRole("button", { name: "translationHub.speakSourceText" }))

    expect(playMock).toHaveBeenCalledWith("How are you today?", DEFAULT_CONFIG.tts, undefined)
  })

  it("stops speech while audio is loading or playing, even if the input is cleared", () => {
    const store = createStore()
    store.set(inputTextAtom, "Hello world")
    speechState.isFetching = true
    const { rerender } = render(
      <Provider store={store}>
        <TextInput />
      </Provider>,
    )

    fireEvent.click(screen.getByRole("button", { name: "speak.fetchingAudio" }))

    speechState.isFetching = false
    speechState.isPlaying = true
    store.set(inputTextAtom, "")
    rerender(
      <Provider store={store}>
        <TextInput />
      </Provider>,
    )
    fireEvent.click(screen.getByRole("button", { name: "action.playing" }))

    expect(stopMock).toHaveBeenCalledTimes(2)
    expect(playMock).not.toHaveBeenCalled()
  })

  it("keeps the translation action available beside speech", () => {
    const store = createStore()
    store.set(inputTextAtom, "Hello world")
    render(
      <Provider store={store}>
        <TextInput />
      </Provider>,
    )

    fireEvent.click(screen.getByRole("button", { name: /translationHub.translate/ }))

    expect(store.get(translateRequestAtom)).toMatchObject({ inputText: "Hello world" })
  })
})
