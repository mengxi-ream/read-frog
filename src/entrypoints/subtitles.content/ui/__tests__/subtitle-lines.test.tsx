// @vitest-environment jsdom
import type { LanguageTag } from "@read-frog/definitions"
import { act, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  currentSubtitleAtom,
  currentTimeMsAtom,
  liveCaptionAtom,
  sourceTrackAtom,
} from "../../atoms"
import { MainSubtitle, TranslationSubtitle } from "../subtitle-lines"

const mockedAtoms = vi.hoisted(() => ({
  languageAtom: null as any,
  videoSubtitlesAtom: null as any,
}))

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string) => (key === "subtitles.state.translating" ? "Translating…" : key),
  },
}))

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  const languageAtom = atom(DEFAULT_CONFIG.language)
  const videoSubtitlesAtom = atom(DEFAULT_CONFIG.videoSubtitles)

  mockedAtoms.languageAtom = languageAtom
  mockedAtoms.videoSubtitlesAtom = videoSubtitlesAtom

  return {
    configFieldsAtomMap: {
      language: languageAtom,
      videoSubtitles: videoSubtitlesAtom,
    },
  }
})

function createStoreWithLanguage(targetCode: LanguageTag) {
  const store = createStore()
  store.set(mockedAtoms.languageAtom, {
    ...DEFAULT_CONFIG.language,
    targetCode,
  })
  store.set(mockedAtoms.videoSubtitlesAtom, DEFAULT_CONFIG.videoSubtitles)
  return store
}

describe("subtitle lines", () => {
  it("applies rtl attributes to translation subtitle for Arabic target language", () => {
    const store = createStoreWithLanguage("ar")

    render(
      <Provider store={store}>
        <TranslationSubtitle content="مرحبًا" />
      </Provider>,
    )

    const line = screen.getByText("مرحبًا")
    expect(line).toHaveAttribute("dir", "rtl")
    expect(line).toHaveAttribute("lang", "ar")
  })

  it("applies ltr attributes to translation subtitle for English target language", () => {
    const store = createStoreWithLanguage("en")

    render(
      <Provider store={store}>
        <TranslationSubtitle content="Hello world" />
      </Provider>,
    )

    const line = screen.getByText("Hello world")
    expect(line).toHaveAttribute("dir", "ltr")
    expect(line).toHaveAttribute("lang", "en")
  })

  it("tags content with its own language over the target language", () => {
    const store = createStoreWithLanguage("zh-Hans")

    render(
      <Provider store={store}>
        <TranslationSubtitle content="مرحبًا" contentLanguage="ar" />
      </Provider>,
    )

    const line = screen.getByText("مرحبًا")
    expect(line).toHaveAttribute("dir", "rtl")
    expect(line).toHaveAttribute("lang", "ar")
  })

  it("keeps main subtitle line without forced dir/lang attributes", () => {
    const store = createStoreWithLanguage("en")

    render(
      <Provider store={store}>
        <MainSubtitle content="Hello world" />
      </Provider>,
    )

    const line = screen.getByText("Hello world")
    expect(line).not.toHaveAttribute("dir")
    expect(line).not.toHaveAttribute("lang")
  })

  it("shows pending indicator when display cue has original but no translation", () => {
    const store = createStoreWithLanguage("en")
    store.set(currentTimeMsAtom, 500)
    store.set(currentSubtitleAtom, null)
    store.set(sourceTrackAtom, [{ text: "Hello", start: 0, end: 1000 }])

    const { container } = render(
      <Provider store={store}>
        <TranslationSubtitle />
      </Provider>,
    )

    expect(container.querySelector("[data-pending='true']")).not.toBeNull()
    expect(screen.getByText("Translating")).toBeTruthy()
  })

  it("fades translation in when the pending cue resolves", () => {
    const store = createStoreWithLanguage("en")
    store.set(currentTimeMsAtom, 500)
    store.set(currentSubtitleAtom, null)
    store.set(sourceTrackAtom, [{ text: "Hello", start: 0, end: 1000 }])

    const { container } = render(
      <Provider store={store}>
        <TranslationSubtitle />
      </Provider>,
    )

    expect(container.querySelector("[data-pending='true']")).not.toBeNull()

    act(() => {
      store.set(currentSubtitleAtom, {
        text: "Hello",
        start: 0,
        end: 1000,
        translation: "你好",
      })
    })

    const line = screen.getByText("你好")
    expect(line).toHaveClass("animate-subtitle-fade-in")
  })

  it("renders the forming tail's translation below the settled one, no ellipsis prefix", () => {
    const store = createStoreWithLanguage("en")
    store.set(liveCaptionAtom, {
      text: "first\nforming",
      start: 0,
      end: 1,
      translation: "settled",
      tentativeTranslation: "forming-zh",
    })

    const { container } = render(
      <Provider store={store}>
        <TranslationSubtitle />
      </Provider>,
    )

    const forming = container.querySelector(".rf-tentative-translation")
    expect(forming).not.toBeNull()
    // The class stays for custom CSS, but no longer dims by default.
    expect(forming).not.toHaveClass("opacity-60")
    expect(forming!.textContent).toContain("forming-zh")
    expect(container.textContent).toContain("settled")
    // The forming tail replaces the old "… " prefix entirely.
    expect(container.textContent).not.toContain("…")
  })

  it("shows the tentative translation even before any sentence has settled", () => {
    const store = createStoreWithLanguage("en")
    store.set(liveCaptionAtom, {
      text: "forming",
      start: 0,
      end: 1,
      translation: "",
      tentativeTranslation: "forming-zh",
    })

    const { container } = render(
      <Provider store={store}>
        <TranslationSubtitle />
      </Provider>,
    )

    // A tentative translation is content, so it must not read as "still pending".
    expect(container.querySelector("[data-pending='true']")).toBeNull()
    expect(container.querySelector(".rf-tentative-translation")?.textContent).toContain(
      "forming-zh",
    )
  })

  it("does not fade translation in for an already translated cue", () => {
    const store = createStoreWithLanguage("en")
    store.set(currentTimeMsAtom, 500)
    store.set(currentSubtitleAtom, {
      text: "Hello",
      start: 0,
      end: 1000,
      translation: "你好",
    })

    render(
      <Provider store={store}>
        <TranslationSubtitle />
      </Provider>,
    )

    const line = screen.getByText("你好")
    expect(line).not.toHaveClass("animate-subtitle-fade-in")
  })

  it("blurs the translation until pointed at when blur translation is on, but not the pending label", () => {
    const store = createStoreWithLanguage("en")
    store.set(mockedAtoms.videoSubtitlesAtom, {
      ...DEFAULT_CONFIG.videoSubtitles,
      style: { ...DEFAULT_CONFIG.videoSubtitles.style, blurTranslation: true },
    })
    store.set(currentTimeMsAtom, 500)
    store.set(currentSubtitleAtom, null)
    store.set(sourceTrackAtom, [{ text: "Hello", start: 0, end: 1000 }])

    const { container } = render(
      <Provider store={store}>
        <TranslationSubtitle />
      </Provider>,
    )

    const placeholder = container.querySelector("[data-pending='true']")
    expect(placeholder).not.toHaveClass("blur-[0.25em]")

    act(() => {
      store.set(currentSubtitleAtom, { text: "Hello", start: 0, end: 1000, translation: "你好" })
    })

    const line = screen.getByText("你好")
    expect(line).toHaveClass("blur-[0.25em]", "[&:hover]:blur-none")
    // A new node, so the blur starts on and its transition does not run from sharp.
    expect(line).not.toBe(placeholder)
  })
})
