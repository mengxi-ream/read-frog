// @vitest-environment jsdom
import type { SelectionSession } from "../atoms"
import type { SpeechLanguage } from "@/hooks/use-text-to-speech"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { readAloudPickAtom } from "@/components/read-aloud-language/use-read-aloud-selection"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { i18n } from "@/utils/i18n"
import { selectionSessionAtom } from "../atoms"
import { SelectionSpeechProvider, SpeakButton, useSelectionSpeech } from "../speak-button"

const tts = vi.hoisted(() => ({
  instances: 0,
  isPlaying: true,
  play: vi.fn<
    (
      text: string,
      ttsConfig: unknown,
      options?: { surface?: string; language?: SpeechLanguage },
    ) => Promise<void> | void
  >(),
  stop: vi.fn<(instance: number) => void>(),
}))

const toastAdd = vi.hoisted(() => vi.fn<(toast: unknown) => void>())

// Each mounted reader gets an id of its own, so the test can tell one shared
// reader from one per component.
vi.mock("@/hooks/use-text-to-speech", async () => {
  const { useState } = await import("react")
  return {
    useTextToSpeech: () => {
      const [instance] = useState(() => ++tts.instances)
      return {
        isFetching: false,
        isPlaying: tts.isPlaying,
        play: async (...args: Parameters<typeof tts.play>) => tts.play(...args),
        stop: () => tts.stop(instance),
      }
    },
  }
})

vi.mock("@/components/ui/base-ui/toast", () => ({ toastManager: { add: toastAdd } }))

afterEach(() => {
  tts.instances = 0
  tts.isPlaying = true
  tts.play.mockReset()
  tts.stop.mockClear()
  toastAdd.mockClear()
  fakeBrowser.reset()
})

function MenuRow() {
  const speech = useSelectionSpeech()
  return (
    <button type="button" data-testid="menu-row" onClick={() => speech.toggle()}>
      {speech.label}
    </button>
  )
}

function renderSpeech(store = createStore()) {
  return render(
    <Provider store={store}>
      <TooltipProvider>
        <SelectionSpeechProvider>
          <SpeakButton />
          <MenuRow />
        </SelectionSpeechProvider>
      </TooltipProvider>
    </Provider>,
  )
}

function selectText(
  store: ReturnType<typeof createStore>,
  text: string,
  { id = 1, paragraph = text }: { id?: number; paragraph?: string } = {},
) {
  const session: SelectionSession = {
    id,
    createdAt: 0,
    selectionSnapshot: { text, ranges: [] },
    contextSnapshot: { text: paragraph, paragraphs: [] },
    noteOrigin: null,
  }
  act(() => {
    store.set(selectionSessionAtom, session)
  })
}

// The language the last reading was asked for.
async function lastReadLanguage() {
  const language = tts.play.mock.lastCall?.[2]?.language
  return typeof language === "function" ? language() : language
}

const ENGLISH_PARAGRAPH =
  "Ask anyone in Amsterdam what makes a brown café special and you will hear the same word. It covers the warm light, the worn wooden tables and the regulars who have sat at the same bar for decades. That word is gezellig."

// Presses Alt+Shift+R on the page and returns the event: claimed when speak ran.
function pressSpeakKey() {
  const event = new KeyboardEvent("keydown", {
    key: "R",
    code: "KeyR",
    altKey: true,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  })
  act(() => {
    document.body.dispatchEvent(event)
  })
  return event
}

describe("SelectionSpeechProvider", () => {
  it("gives the speak button and the menu one reader, so either shows and stops its playback", () => {
    renderSpeech()

    expect(tts.instances).toBe(1)
    // The button and the row both read as playing.
    expect(screen.getAllByRole("button", { name: i18n.t("action.playing") })).toHaveLength(2)

    fireEvent.click(screen.getByTestId("menu-row"))
    expect(tts.stop).toHaveBeenCalledWith(1)
  })

  it("reads the selection aloud from its key, reported as a shortcut", () => {
    tts.isPlaying = false
    const store = createStore()
    selectText(store, "Hello there")
    renderSpeech(store)

    const event = pressSpeakKey()

    expect(tts.play).toHaveBeenCalledWith("Hello there", DEFAULT_CONFIG.tts, {
      surface: "shortcut",
      language: expect.any(Function),
    })
    expect(event.defaultPrevented).toBe(true)
  })

  it("reads the selection from its key in the language of the paragraph around it", async () => {
    tts.isPlaying = false
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    pressSpeakKey()

    await expect(lastReadLanguage()).resolves.toEqual({ language: "en", source: "context" })
  })

  it("reads a selection made with the keyboard, which the toolbar never recorded", () => {
    tts.isPlaying = false
    const paragraph = document.createElement("p")
    paragraph.textContent = "Selected with Shift and the arrow keys"
    document.body.appendChild(paragraph)
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    window.getSelection()!.addRange(range)
    renderSpeech()

    try {
      const event = pressSpeakKey()

      expect(tts.play).toHaveBeenCalledWith(
        "Selected with Shift and the arrow keys",
        DEFAULT_CONFIG.tts,
        { surface: "shortcut", language: expect.any(Function) },
      )
      expect(event.defaultPrevented).toBe(true)
    } finally {
      window.getSelection()!.removeAllRanges()
      paragraph.remove()
    }
  })

  it("stops the reading in progress from its key", () => {
    renderSpeech()

    const event = pressSpeakKey()

    expect(tts.stop).toHaveBeenCalledWith(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it("leaves the key to the page when there is nothing to read", () => {
    tts.isPlaying = false
    renderSpeech()

    const event = pressSpeakKey()

    expect(tts.play).not.toHaveBeenCalled()
    expect(toastAdd).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it("leaves the key to the page while speak is turned off", async () => {
    const store = createStore()
    const config = structuredClone(DEFAULT_CONFIG)
    config.selectionToolbar.features.speak.enabled = false
    // The config atom reloads from storage once mounted.
    await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
    store.set(configAtom, config)
    renderSpeech(store)
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))

    expect(pressSpeakKey().defaultPrevented).toBe(false)
    expect(tts.stop).not.toHaveBeenCalled()
  })

  it("absorbs rejected playback promises from button click and shortcut without unhandledRejection", async () => {
    tts.isPlaying = false
    tts.play.mockRejectedValue(
      new Error(
        "A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received",
      ),
    )

    const unhandledRejections: unknown[] = []
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason)
    }
    process.on("unhandledRejection", onUnhandledRejection)

    try {
      const store = createStore()
      selectText(store, "Hello there")
      renderSpeech(store)

      fireEvent.click(screen.getByTestId("menu-row"))
      pressSpeakKey()
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)))

      expect(tts.play).toHaveBeenCalledTimes(2)
      expect(unhandledRejections).toEqual([])
    } finally {
      process.off("unhandledRejection", onUnhandledRejection)
    }
  })
})

describe("Read aloud in", () => {
  afterEach(async () => {
    await storage.removeItem("local:readAloudRecentPicks")
  })

  async function openMenu() {
    fireEvent.click(screen.getByRole("button", { name: "speak.readAloudIn" }))
    return screen.findByRole("dialog", { name: "speak.readAloudIn" })
  }

  it("offers Auto's language and the languages picked lately, and reads at once in the one picked", async () => {
    tts.isPlaying = false
    await storage.setItem("local:readAloudRecentPicks", ["nl"])
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    await openMenu()
    const auto = await screen.findByRole("button", { name: "English auto" })
    expect(auto).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(await screen.findByRole("button", { name: "Dutch" }))

    expect(tts.play).toHaveBeenCalledExactlyOnceWith("gezellig", DEFAULT_CONFIG.tts, {
      language: { language: "nl", source: "picked" },
    })
    expect(store.get(readAloudPickAtom)).toEqual({ key: "selection:1", language: "nl" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    // The speaker and the "more" menu's row read in the pick from now on,
    // until the next selection.
    const [speaker] = screen.getAllByRole("button", { name: "action.speak" })
    fireEvent.click(speaker!)
    await expect(lastReadLanguage()).resolves.toEqual({ language: "nl", source: "picked" })
    fireEvent.click(screen.getByTestId("menu-row"))
    await expect(lastReadLanguage()).resolves.toEqual({ language: "nl", source: "picked" })

    selectText(store, "gezellig", { id: 2, paragraph: ENGLISH_PARAGRAPH })
    fireEvent.click(screen.getByTestId("menu-row"))
    await expect(lastReadLanguage()).resolves.toEqual({ language: "en", source: "context" })
  })

  it("finds every other language under More languages, and remembers the pick", async () => {
    tts.isPlaying = false
    await storage.setItem("local:readAloudRecentPicks", ["nl"])
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    await openMenu()
    fireEvent.click(await screen.findByRole("button", { name: "speak.moreLanguages" }))
    const search = await screen.findByPlaceholderText("translationHub.searchLanguages")
    fireEvent.change(search, { target: { value: "German" } })
    const german = await screen.findByRole("option", { name: /^German/ })
    fireEvent.pointerDown(german)
    fireEvent.click(german)

    expect(tts.play).toHaveBeenCalledExactlyOnceWith("gezellig", DEFAULT_CONFIG.tts, {
      language: { language: "de", source: "picked" },
    })
    await waitFor(async () => {
      expect(await storage.getItem("local:readAloudRecentPicks")).toEqual(["de", "nl"])
    })
  })

  it("reads from its key in the language picked, while the page still has the selection", async () => {
    tts.isPlaying = false
    const word = document.createElement("p")
    word.textContent = "gezellig"
    document.body.appendChild(word)
    const store = createStore()
    // An id no session read from the page gets in this file.
    selectText(store, "gezellig", { id: 1000, paragraph: ENGLISH_PARAGRAPH })
    store.set(readAloudPickAtom, { key: "selection:1000", language: "nl" })
    renderSpeech(store)
    const range = document.createRange()
    range.selectNodeContents(word)
    window.getSelection()!.addRange(range)

    try {
      pressSpeakKey()
      await expect(lastReadLanguage()).resolves.toEqual({ language: "nl", source: "picked" })
    } finally {
      window.getSelection()!.removeAllRanges()
      word.remove()
    }
  })

  it("leaves focus and the page's selection alone wherever the menu is pressed", async () => {
    tts.isPlaying = false
    await storage.setItem("local:readAloudRecentPicks", ["nl"])
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    const menu = await openMenu()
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

  it("opens by hovering the chevron, with no press", async () => {
    tts.isPlaying = false
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    const chevron = screen.getByRole("button", { name: "speak.readAloudIn" })
    fireEvent.mouseEnter(chevron)
    fireEvent.mouseMove(chevron)

    expect(await screen.findByRole("dialog", { name: "speak.readAloudIn" })).toBeInTheDocument()
    // Hovering only opens the menu: nothing is read until a language is picked.
    expect(tts.play).not.toHaveBeenCalled()
  })

  it("still opens by hovering after a press opened the menu and a language was picked", async () => {
    tts.isPlaying = false
    await storage.setItem("local:readAloudRecentPicks", ["nl"])
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    await openMenu()
    fireEvent.click(await screen.findByRole("button", { name: "Dutch" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    // Base UI keeps hover from opening a menu while it thinks a press opened it
    // last, so the pick has to close the menu through Base UI too.
    const chevron = screen.getByRole("button", { name: "speak.readAloudIn" })
    fireEvent.mouseEnter(chevron)
    fireEvent.mouseMove(chevron)
    expect(await screen.findByRole("dialog", { name: "speak.readAloudIn" })).toBeInTheDocument()
  })

  it("still opens by hovering after a press opened the menu and More languages picked one", async () => {
    tts.isPlaying = false
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    await openMenu()
    fireEvent.click(await screen.findByRole("button", { name: "speak.moreLanguages" }))
    const search = await screen.findByPlaceholderText("translationHub.searchLanguages")
    fireEvent.change(search, { target: { value: "German" } })
    const german = await screen.findByRole("option", { name: /^German/ })
    fireEvent.pointerDown(german)
    fireEvent.click(german)
    await waitFor(() =>
      expect(screen.queryByPlaceholderText("translationHub.searchLanguages")).toBeNull(),
    )

    const chevron = screen.getByRole("button", { name: "speak.readAloudIn" })
    fireEvent.mouseEnter(chevron)
    fireEvent.mouseMove(chevron)
    expect(await screen.findByRole("dialog", { name: "speak.readAloudIn" })).toBeInTheDocument()
  })

  it("still opens by hovering after a press took over the hover-opened menu and a language was picked", async () => {
    tts.isPlaying = false
    await storage.setItem("local:readAloudRecentPicks", ["nl"])
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    const chevron = screen.getByRole("button", { name: "speak.readAloudIn" })
    fireEvent.mouseEnter(chevron)
    fireEvent.mouseMove(chevron)
    await screen.findByRole("dialog", { name: "speak.readAloudIn" })
    // A press within half a second keeps the menu open and makes it press-opened.
    fireEvent.click(chevron)
    fireEvent.click(await screen.findByRole("button", { name: "Dutch" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    fireEvent.mouseEnter(chevron)
    fireEvent.mouseMove(chevron)
    expect(await screen.findByRole("dialog", { name: "speak.readAloudIn" })).toBeInTheDocument()
  })

  it("leaves focus where it is when a language is picked from a hover-opened menu", async () => {
    tts.isPlaying = false
    await storage.setItem("local:readAloudRecentPicks", ["nl"])
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    const chevron = screen.getByRole("button", { name: "speak.readAloudIn" })
    // The page's text is selected and focus is on the page, as after a drag.
    expect(document.activeElement).toBe(document.body)
    fireEvent.mouseEnter(chevron)
    fireEvent.mouseMove(chevron)
    fireEvent.click(await screen.findByRole("button", { name: "Dutch" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))

    // Hovering never took focus, so closing must not hand any to the chevron:
    // the next Space or Enter would press it and open the menu again.
    expect(document.activeElement).toBe(document.body)
  })

  it("leaves focus where it is when Escape closes a hover-opened menu", async () => {
    tts.isPlaying = false
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    const chevron = screen.getByRole("button", { name: "speak.readAloudIn" })
    expect(document.activeElement).toBe(document.body)
    fireEvent.mouseEnter(chevron)
    fireEvent.mouseMove(chevron)
    await screen.findByRole("dialog", { name: "speak.readAloudIn" })
    fireEvent.keyDown(document.body, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))

    expect(document.activeElement).toBe(document.body)
  })

  it("hands focus back to the chevron when Escape closes a menu a press took over", async () => {
    tts.isPlaying = false
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    const chevron = screen.getByRole("button", { name: "speak.readAloudIn" })
    fireEvent.mouseEnter(chevron)
    fireEvent.mouseMove(chevron)
    await screen.findByRole("dialog", { name: "speak.readAloudIn" })
    // A press within half a second makes it a press-opened menu, which takes
    // focus into itself, so focus has somewhere to come back from.
    fireEvent.click(chevron)
    fireEvent.keyDown(document.body, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))

    expect(document.activeElement).toBe(chevron)
  })

  it("keeps More languages open while the pointer passes over the chevron, or rests on it again", async () => {
    tts.isPlaying = false
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    renderSpeech(store)

    const chevron = screen.getByRole("button", { name: "speak.readAloudIn" })
    fireEvent.mouseEnter(chevron)
    fireEvent.mouseMove(chevron)
    const menu = await screen.findByRole("dialog", { name: "speak.readAloudIn" })
    // Into the menu, as a pointer on its way to a row.
    fireEvent.mouseLeave(chevron, { relatedTarget: menu })
    fireEvent.mouseEnter(menu)
    fireEvent.mouseMove(menu)
    fireEvent.click(await screen.findByRole("button", { name: "speak.moreLanguages" }))
    await screen.findByPlaceholderText("translationHub.searchLanguages")

    // The chevron's hover is still live: a pointer that passes over it and
    // leaves makes Base UI close the menu the list replaced, which would close
    // the list; resting on it again would open the menu over the list.
    fireEvent.mouseEnter(chevron)
    fireEvent.mouseLeave(chevron, { relatedTarget: document.body })
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)))
    expect(screen.getByPlaceholderText("translationHub.searchLanguages")).toBeInTheDocument()

    fireEvent.mouseEnter(chevron)
    fireEvent.mouseMove(chevron)
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)))
    expect(screen.getByPlaceholderText("translationHub.searchLanguages")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "speak.moreLanguages" })).toBeNull()
  })

  it("goes back to Auto from the menu", async () => {
    tts.isPlaying = false
    const store = createStore()
    selectText(store, "gezellig", { paragraph: ENGLISH_PARAGRAPH })
    store.set(readAloudPickAtom, { key: "selection:1", language: "nl" })
    renderSpeech(store)

    await openMenu()
    fireEvent.click(await screen.findByRole("button", { name: "English auto" }))

    await expect(lastReadLanguage()).resolves.toEqual({ language: "en", source: "context" })
    expect(store.get(readAloudPickAtom)).toBeNull()
  })
})
