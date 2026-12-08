// @vitest-environment jsdom
import type { SelectionSession } from "../selection-toolbar/atoms"
import type { SpeechLanguage } from "@/hooks/use-text-to-speech"
import { act, cleanup, render } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readAloudPickAtom } from "@/components/read-aloud-language/use-read-aloud-selection"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { setDetectedPageLanguage } from "@/utils/content/detected-page-language"
import { selectionSessionAtom } from "../selection-toolbar/atoms"
import { useContextMenuReadAloud } from "../use-context-menu-read-aloud"

const { onMessageMock, playMock } = vi.hoisted(() => ({
  onMessageMock: vi.fn<(...args: any[]) => any>(() => () => {}),
  playMock: vi.fn<
    (text: string, config: unknown, options?: { language?: SpeechLanguage }) => Promise<void>
  >(async () => {}),
}))

vi.mock("@/utils/message", () => ({
  onMessage: (...args: unknown[]) => onMessageMock(...args),
}))

vi.mock("@/hooks/use-text-to-speech", () => ({
  useTextToSpeech: () => ({ play: playMock }),
}))

const TTS_CONFIG = DEFAULT_CONFIG.tts

function Harness() {
  useContextMenuReadAloud()
  return null
}

function renderHarness(store = createStore()) {
  store.set(configAtom, DEFAULT_CONFIG)
  render(
    <Provider store={store}>
      <Harness />
    </Provider>,
  )
  return store
}

function readAloudFromContextMenu(data: { selectionText: string; fromEbookSection?: boolean }) {
  const registration = onMessageMock.mock.calls.findLast(
    (call) => call[0] === "readAloudSelectionFromContextMenu",
  )
  if (!registration) {
    throw new Error("Read aloud message handler not registered")
  }
  ;(registration[1] as (message: { data: typeof data }) => void)({ data })
}

// What the menu asks for: the text read in the language worked out for it.
const IN_ITS_LANGUAGE = { language: expect.any(Function) }

// The language the last reading was asked for.
async function lastReadLanguage() {
  const language = playMock.mock.lastCall?.[2]?.language
  return typeof language === "function" ? language() : language
}

const ENGLISH_PARAGRAPH =
  "Ask anyone in Amsterdam what makes a brown café special and you will hear the same word. It covers the warm light, the worn wooden tables and the regulars who have sat at the same bar for decades. That word is gezellig."
const GERMAN_PARAGRAPH =
  "Die braunen Cafés verdanken ihren Namen dem Tabakrauch vieler Jahrhunderte, der Wände und Decken dunkel gefärbt hat. Wer an einem kalten Abend hereinkommt, bleibt gern bei einem Glas Bier sitzen. Man findet sie bis heute gemütlich."

describe("useContextMenuReadAloud", () => {
  beforeEach(() => {
    // Text selected in this frame, such as the reader page's header.
    const paragraph = document.createElement("p")
    paragraph.textContent = "Reader page header"
    document.body.append(paragraph)
    window.getSelection()?.selectAllChildren(paragraph)
  })

  afterEach(() => {
    cleanup()
    window.getSelection()?.removeAllRanges()
    document.body.replaceChildren()
    setDetectedPageLanguage(undefined)
    vi.clearAllMocks()
  })

  it("reads this frame's own selection for a menu opened in this frame", () => {
    renderHarness()

    readAloudFromContextMenu({ selectionText: "Reader page header" })

    expect(playMock).toHaveBeenCalledWith("Reader page header", TTS_CONFIG, IN_ITS_LANGUAGE)
  })

  it("reads the menu's text when this frame's selection changed after the menu opened", () => {
    renderHarness()

    // The menu was opened on "Earlier selection"; the header was selected since.
    readAloudFromContextMenu({ selectionText: "Earlier selection" })

    expect(playMock).toHaveBeenCalledWith("Earlier selection", TTS_CONFIG, IN_ITS_LANGUAGE)
  })

  it("reads this frame's selection without the furigana the menu's text keeps", () => {
    const paragraph = document.createElement("p")
    paragraph.innerHTML = "<ruby>漢字<rt>かんじ</rt></ruby>を読む"
    document.body.replaceChildren(paragraph)
    window.getSelection()?.selectAllChildren(paragraph)
    renderHarness()

    readAloudFromContextMenu({ selectionText: "漢字かんじを読む" })

    expect(playMock).toHaveBeenCalledWith("漢字を読む", TTS_CONFIG, IN_ITS_LANGUAGE)
  })

  it("reads this frame's selection, line breaks and all, when the menu's text differs only in whitespace", () => {
    const poem = document.createElement("p")
    poem.style.whiteSpace = "pre-line"
    poem.textContent = "First line\nSecond line"
    document.body.replaceChildren(poem)
    window.getSelection()?.selectAllChildren(poem)
    renderHarness()

    readAloudFromContextMenu({ selectionText: "First line Second line" })

    expect(playMock).toHaveBeenCalledWith("First line\nSecond line", TTS_CONFIG, IN_ITS_LANGUAGE)
  })

  it("reads all of this frame's selection when the menu's text is its first 16,384 characters", () => {
    const article = document.createElement("p")
    article.textContent = Array.from({ length: 3000 }, (_, index) => `word${index}`).join(" ")
    document.body.replaceChildren(article)
    window.getSelection()?.selectAllChildren(article)
    renderHarness()

    // Firefox cuts a menu's selection text at 16,384 characters, mid-word.
    readAloudFromContextMenu({ selectionText: article.textContent.slice(0, 16_384).trim() })

    expect(playMock).toHaveBeenCalledWith(article.textContent, TTS_CONFIG, IN_ITS_LANGUAGE)
  })

  it("reads the menu's text, not this frame's selection, for a menu opened in an ebook section", () => {
    renderHarness()

    readAloudFromContextMenu({ selectionText: "punched", fromEbookSection: true })

    expect(playMock).toHaveBeenCalledWith("punched", TTS_CONFIG, IN_ITS_LANGUAGE)
  })

  it("reads the toolbar's selection in its language: the one picked for it, else the one around it", async () => {
    const store = createStore()
    const session: SelectionSession = {
      id: 3,
      createdAt: 0,
      selectionSnapshot: { text: "gezellig", ranges: [] },
      contextSnapshot: { text: ENGLISH_PARAGRAPH, paragraphs: [] },
      noteOrigin: null,
    }
    store.set(selectionSessionAtom, session)
    renderHarness(store)

    readAloudFromContextMenu({ selectionText: "gezellig" })
    expect(playMock).toHaveBeenCalledWith("gezellig", TTS_CONFIG, IN_ITS_LANGUAGE)
    await expect(lastReadLanguage()).resolves.toEqual({ language: "en", source: "context" })

    act(() => {
      store.set(readAloudPickAtom, { key: "selection:3", language: "nl" })
    })
    readAloudFromContextMenu({ selectionText: "gezellig" })
    await expect(lastReadLanguage()).resolves.toEqual({ language: "nl", source: "picked" })
  })

  it("reads other text in the page's language", async () => {
    setDetectedPageLanguage({ url: window.location.href, code: "fr" })
    renderHarness()

    readAloudFromContextMenu({ selectionText: "Earlier selection" })

    await expect(lastReadLanguage()).resolves.toEqual({ language: "fr", source: "context" })
  })

  it("reads a selection the toolbar never recorded in its paragraph's language, as the speak key does", async () => {
    setDetectedPageLanguage({ url: window.location.href, code: "en" })
    const paragraph = document.createElement("p")
    paragraph.textContent = GERMAN_PARAGRAPH
    document.body.replaceChildren(paragraph)
    // Made with the keyboard, say: the toolbar records a selection on mouseup.
    const start = GERMAN_PARAGRAPH.indexOf("gemütlich")
    const range = document.createRange()
    range.setStart(paragraph.firstChild!, start)
    range.setEnd(paragraph.firstChild!, start + "gemütlich".length)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    renderHarness()

    readAloudFromContextMenu({ selectionText: "gemütlich" })

    expect(playMock).toHaveBeenCalledWith("gemütlich", TTS_CONFIG, IN_ITS_LANGUAGE)
    await expect(lastReadLanguage()).resolves.toEqual({ language: "de", source: "context" })
  })

  it("reads long text whose selection is gone in the language of its own words", async () => {
    setDetectedPageLanguage({ url: window.location.href, code: "en" })
    renderHarness()

    readAloudFromContextMenu({ selectionText: GERMAN_PARAGRAPH })

    await expect(lastReadLanguage()).resolves.toEqual({ language: "de", source: "context" })
  })

  it("reads a book section's text without the reader page's language", async () => {
    setDetectedPageLanguage({ url: window.location.href, code: "en" })
    renderHarness()

    readAloudFromContextMenu({ selectionText: "Oui, monsieur.", fromEbookSection: true })

    await expect(lastReadLanguage()).resolves.toEqual({ language: null, source: "fallback" })
  })

  it("absorbs rejected playback promises without emitting unhandledRejection", async () => {
    const unhandledRejections: unknown[] = []
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason)
    }
    process.on("unhandledRejection", onUnhandledRejection)

    try {
      playMock.mockRejectedValueOnce(
        new Error(
          "A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received",
        ),
      )
      renderHarness()

      readAloudFromContextMenu({ selectionText: "Reader page header" })
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(playMock).toHaveBeenCalledWith("Reader page header", TTS_CONFIG, IN_ITS_LANGUAGE)
      expect(unhandledRejections).toEqual([])
    } finally {
      process.off("unhandledRejection", onUnhandledRejection)
    }
  })
})
