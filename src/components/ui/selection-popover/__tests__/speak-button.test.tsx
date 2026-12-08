// @vitest-environment jsdom
import type { SpeechLanguage } from "@/hooks/use-text-to-speech"
import type { ReadAloudSource } from "@/utils/read-aloud/language"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import {
  readAloudPickAtom,
  ReadAloudSourceContext,
} from "@/components/read-aloud-language/use-read-aloud-selection"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { SpeakButton } from "../speak-button"

const { ttsPlayMock } = vi.hoisted(() => ({
  ttsPlayMock:
    vi.fn<
      (text: string, config: unknown, options?: { language?: SpeechLanguage }) => Promise<void>
    >(),
}))

vi.mock("@/hooks/use-text-to-speech", () => ({
  useTextToSpeech: () => ({
    play: ttsPlayMock,
    stop: vi.fn<() => void>(),
    isFetching: false,
    isPlaying: false,
  }),
}))

const SOURCE: ReadAloudSource = {
  key: "selection:1",
  text: "gezellig",
  origin: {
    paragraph:
      "Ask anyone in Amsterdam what makes a brown café special and you will hear the same word. It covers the warm light, the worn wooden tables and the regulars who have sat at the same bar for decades. That word is gezellig.",
  },
}

function renderSpeaker() {
  const store = createStore()
  store.set(configAtom, DEFAULT_CONFIG)
  render(
    <Provider store={store}>
      <ReadAloudSourceContext value={SOURCE}>
        <SpeakButton text={SOURCE.text} />
      </ReadAloudSourceContext>
    </Provider>,
  )
  return { store, speaker: screen.getByRole("button", { name: "action.speak" }) }
}

// The language the last reading was asked for.
async function lastReadLanguage() {
  const language = ttsPlayMock.mock.lastCall?.[2]?.language
  return typeof language === "function" ? language() : language
}

beforeEach(async () => {
  ttsPlayMock.mockResolvedValue(undefined)
  await storage.setItem("local:readAloudRecentPicks", ["nl"])
})

afterEach(async () => {
  cleanup()
  vi.clearAllMocks()
  await storage.removeItem("local:readAloudRecentPicks")
})

describe("the popover's source speaker", () => {
  it("reads the selection in the language around it when pressed, and opens no menu", async () => {
    const { speaker } = renderSpeaker()

    fireEvent.click(speaker)

    expect(ttsPlayMock).toHaveBeenCalledExactlyOnceWith(SOURCE.text, DEFAULT_CONFIG.tts, {
      language: expect.any(Function),
    })
    await expect(lastReadLanguage()).resolves.toEqual({ language: "en", source: "context" })
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("opens Read aloud in on hover, and reads in the language picked there from then on", async () => {
    const { store, speaker } = renderSpeaker()

    // The menu opens once the pointer rests on the speaker.
    fireEvent.mouseEnter(speaker)
    fireEvent.mouseMove(speaker)
    await screen.findByRole("dialog", { name: "speak.readAloudIn" })
    expect(await screen.findByRole("button", { name: "English auto" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    fireEvent.click(await screen.findByRole("button", { name: "Dutch" }))

    await expect(lastReadLanguage()).resolves.toEqual({ language: "nl", source: "picked" })
    expect(store.get(readAloudPickAtom)).toEqual({ key: SOURCE.key, language: "nl" })

    fireEvent.click(speaker)
    await expect(lastReadLanguage()).resolves.toEqual({ language: "nl", source: "picked" })
  })

  it("leaves focus where it is wherever its menu is pressed, so the popover stays open", async () => {
    const { speaker } = renderSpeaker()
    fireEvent.mouseEnter(speaker)
    fireEvent.mouseMove(speaker)
    const menu = await screen.findByRole("dialog", { name: "speak.readAloudIn" })

    for (const part of [
      within(menu).getByText("speak.readAloudIn"),
      within(menu).getByRole("separator"),
      await within(menu).findByRole("button", { name: "Dutch" }),
      menu,
    ]) {
      // False: the press's default was prevented.
      expect(fireEvent.mouseDown(part)).toBe(false)
    }
  })

  it("keeps More languages open while the pointer moves on, or rests on the speaker again", async () => {
    const { speaker } = renderSpeaker()
    fireEvent.mouseEnter(speaker)
    fireEvent.mouseMove(speaker)
    const menu = await screen.findByRole("dialog", { name: "speak.readAloudIn" })
    // Into the menu, as a pointer on its way to a row.
    fireEvent.mouseLeave(speaker, { relatedTarget: menu })
    fireEvent.mouseEnter(menu)
    fireEvent.mouseMove(menu)
    fireEvent.click(await screen.findByRole("button", { name: "speak.moreLanguages" }))
    await screen.findByPlaceholderText("translationHub.searchLanguages")

    fireEvent.mouseMove(document.body, { clientX: 500, clientY: 500 })
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(screen.getByPlaceholderText("translationHub.searchLanguages")).toBeInTheDocument()

    fireEvent.mouseEnter(speaker)
    fireEvent.mouseMove(speaker)
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(screen.getByPlaceholderText("translationHub.searchLanguages")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "speak.moreLanguages" })).toBeNull()
  })
})
