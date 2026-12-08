// @vitest-environment jsdom
import type { LanguageTag } from "@read-frog/definitions"
import type { ReactNode } from "react"
import type { ExtensionSpeak } from "../use-extension-speak-adapter"
import type { ReadAloudSelection } from "@/components/read-aloud-language/use-read-aloud-selection"
import type { SpeechLanguage } from "@/hooks/use-text-to-speech"
import type { TTSConfig } from "@/types/config/tts"
import type { ReadAloudLanguage } from "@/utils/read-aloud/language"
import { cleanup, renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"

interface PlayOptions {
  language?: SpeechLanguage
  quiet?: boolean
  readAgainOnSwitch?: boolean
}

const playMock = vi.fn<(text: string, config: TTSConfig, options?: PlayOptions) => Promise<void>>(
  async () => {},
)
const stopMock = vi.fn<() => void>()

vi.mock("@/hooks/use-text-to-speech", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-text-to-speech")>()),
  useTextToSpeech: () => ({ play: playMock, stop: stopMock, isPlaying: false }),
}))

const { resolveTriggerLanguage, useExtensionSpeakAdapter } =
  await import("../use-extension-speak-adapter")

const DUTCH_PICK: ReadAloudLanguage = { language: "nl", source: "picked" }

function selectionIn(language: ReadAloudLanguage): ReadAloudSelection {
  return {
    source: { key: "selection:1", text: "gezellig", origin: {} },
    picked: language.source === "picked" ? language.language : null,
    resolveAuto: async () => ({ language: "en", source: "context" }),
    resolve: async () => language,
    pick: () => {},
  }
}

function wrapper({ children }: { children: ReactNode }) {
  return <Provider store={createStore()}>{children}</Provider>
}

function renderSpeak({
  autoplay,
  selection = selectionIn(DUTCH_PICK),
  targetCode = "zh-Hans",
}: { autoplay?: boolean; selection?: ReadAloudSelection; targetCode?: LanguageTag } = {}) {
  return renderHook(() => useExtensionSpeakAdapter({ autoplay, selection, targetCode }), {
    wrapper,
  }).result.current
}

async function play(
  text: string,
  {
    selection,
    ...options
  }: { lang?: string; autoplay?: boolean; selection?: ReadAloudSelection } = {},
) {
  const { options: speak } = renderSpeak({ selection })
  await speak.adapter.play(text, {
    ...options,
    signal: new AbortController().signal,
    onStart: () => {},
  })
  return playMock.mock.calls.at(-1)?.[2]
}

async function playedLanguage(text: string, lang?: string, selection?: ReadAloudSelection) {
  const language = (await play(text, { lang, selection }))?.language
  return typeof language === "function" ? language() : language
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("useExtensionSpeakAdapter", () => {
  it("reads a trigger in the language its layout names", async () => {
    await expect(playedLanguage("hola", "es-ES")).resolves.toEqual({
      language: "es",
      source: "context",
    })
    // Chinese goes by region: Taiwan reads in Traditional Chinese.
    await expect(playedLanguage("你好", "zh-TW")).resolves.toEqual({
      language: "zh-Hant",
      source: "context",
    })
  })

  it("reads a trigger whose layout names no language it knows in the selection's or the answer's", async () => {
    await expect(playedLanguage("gezellig")).resolves.toEqual(DUTCH_PICK)
    await expect(playedLanguage("gezellig", "not a language")).resolves.toEqual(DUTCH_PICK)
    // Only the answer's language, Chinese, can write this.
    await expect(playedLanguage("温馨舒适")).resolves.toEqual({
      language: "zh-Hans",
      source: "context",
    })
  })

  it("reads the answer's text in its language while the selection's is unknown, by the selected text's script", async () => {
    // The selected text, "gezellig", is in a script Chinese doesn't write.
    const unknown = selectionIn({ language: null, source: "fallback" })
    await expect(playedLanguage("温馨舒适", undefined, unknown)).resolves.toEqual({
      language: "zh-Hans",
      source: "context",
    })
  })

  it("plays a run nobody pressed for quietly, so a failure shows no toast", async () => {
    expect((await play("hola", { lang: "es", autoplay: true }))?.quiet).toBe(true)
    expect((await play("hola", { lang: "es" }))?.quiet).toBe(false)
  })

  // A run the toast starts would play while its trigger shows idle: the layout
  // tracks only the runs it starts, so the trigger reads again after the switch.
  it("asks the toast's Read Frog voice switch not to read the text again", async () => {
    expect((await play("hello"))?.readAgainOnSwitch).toBe(false)
  })

  it("asks the layout to read its marked trigger only where the host turns autoplay on", () => {
    expect(renderSpeak().options.autoplay).toBe(false)
    expect(renderSpeak({ autoplay: true }).options.autoplay).toBe(true)
  })

  it("reads text in a language picked from a speaker's menu", () => {
    const { read } = renderSpeak()
    read("gezellig", { language: "de", source: "picked" })

    expect(playMock).toHaveBeenCalledExactlyOnceWith("gezellig", expect.anything(), {
      language: { language: "de", source: "picked" },
    })
  })

  describe("a reading started from a speaker's menu, which the layout shows as idle", () => {
    const GERMAN: SpeechLanguage = { language: "de", source: "picked" }
    const press = (speak: ExtensionSpeak, text: string) =>
      speak.options.adapter.play(text, {
        signal: new AbortController().signal,
        onStart: () => {},
      })

    it("stops when its speaker is pressed, instead of starting over", async () => {
      const speak = renderSpeak()
      // Still playing.
      playMock.mockReturnValueOnce(new Promise(() => {}))
      speak.read("gezellig", GERMAN)

      await press(speak, "gezellig")
      expect(stopMock).toHaveBeenCalledOnce()
      expect(playMock).toHaveBeenCalledOnce()

      // The next press reads again.
      await press(speak, "gezellig")
      expect(playMock).toHaveBeenCalledTimes(2)
    })

    it("gives way to another speaker's text", async () => {
      const speak = renderSpeak()
      playMock.mockReturnValueOnce(new Promise(() => {}))
      speak.read("gezellig", GERMAN)

      await press(speak, "cozy")
      expect(playMock).toHaveBeenCalledTimes(2)
      expect(playMock.mock.lastCall?.[0]).toBe("cozy")
    })

    it("stops when the card goes, unless it already ended", async () => {
      const playing = renderHook(
        () =>
          useExtensionSpeakAdapter({ selection: selectionIn(DUTCH_PICK), targetCode: "zh-Hans" }),
        { wrapper },
      )
      playMock.mockReturnValueOnce(new Promise(() => {}))
      playing.result.current.read("gezellig", GERMAN)
      playing.unmount()
      expect(stopMock).toHaveBeenCalledOnce()

      const ended = renderHook(
        () =>
          useExtensionSpeakAdapter({ selection: selectionIn(DUTCH_PICK), targetCode: "zh-Hans" }),
        { wrapper },
      )
      ended.result.current.read("gezellig", GERMAN)
      await vi.waitFor(() => expect(playMock).toHaveBeenCalledTimes(2))
      await new Promise((resolve) => setTimeout(resolve, 0))
      ended.unmount()
      expect(stopMock).toHaveBeenCalledOnce()
    })
  })
})

describe("resolveTriggerLanguage", () => {
  const english = async (): Promise<ReadAloudLanguage> => ({ language: "en", source: "context" })

  it("takes the language the layout names without asking for the selection's", async () => {
    const selectionLanguage = vi.fn<() => Promise<ReadAloudLanguage>>(english)

    await expect(
      resolveTriggerLanguage("bonjour", "fr", "Collection", selectionLanguage, "zh-Hans"),
    ).resolves.toEqual({
      language: "fr",
      source: "context",
    })
    expect(selectionLanguage).not.toHaveBeenCalled()
  })

  it("chooses between the selection's language and the answer's for other text", async () => {
    await expect(
      resolveTriggerLanguage("Collection", undefined, "Collection", english, "zh-Hans"),
    ).resolves.toEqual({
      language: "en",
      source: "context",
    })
    await expect(
      resolveTriggerLanguage("收藏", undefined, "Collection", english, "zh-Hans"),
    ).resolves.toEqual({
      language: "zh-Hans",
      source: "context",
    })
  })

  it("reads the selected text in a language picked for a script that is not its usual one", async () => {
    // CLDR writes Serbian in Cyrillic only.
    const serbian = async (): Promise<ReadAloudLanguage> => ({ language: "sr", source: "picked" })
    await expect(
      resolveTriggerLanguage("hvala", undefined, "hvala", serbian, "en"),
    ).resolves.toEqual({
      language: "sr",
      source: "picked",
    })
  })
})
