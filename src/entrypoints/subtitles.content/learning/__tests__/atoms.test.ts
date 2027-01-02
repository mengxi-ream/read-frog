import { afterEach, describe, expect, it } from "vitest"
import { customActionRequestAtom } from "@/components/custom-action/atoms"
import {
  currentSubtitleAtom,
  sourceLanguageAtom,
  sourceTrackAtom,
  subtitlesStore,
  translatedTrackAtom,
} from "../../atoms"
import { lookUpAtom, subtitleTokensAtom, wordLookupAtom } from "../atoms"

function showCue(text: string, translation?: string) {
  subtitlesStore.set(currentSubtitleAtom, { text, translation, start: 0, end: 5000 })
}

function indexOf(word: string) {
  return subtitlesStore.get(subtitleTokensAtom).findIndex((token) => token.text === word)
}

describe("word lookup atoms", () => {
  afterEach(() => {
    subtitlesStore.set(lookUpAtom, null)
    subtitlesStore.set(currentSubtitleAtom, null)
    subtitlesStore.set(sourceTrackAtom, [])
    subtitlesStore.set(translatedTrackAtom, [])
    subtitlesStore.set(sourceLanguageAtom, null)
  })

  it("looks up a word with Dictionary, using the cue and its translation as context", () => {
    showCue("I'm running out of patience.", "我快没耐心了。")

    subtitlesStore.set(lookUpAtom, indexOf("patience"))

    expect(subtitlesStore.get(wordLookupAtom)).toEqual({ cueStart: 0, index: indexOf("patience") })
    expect(subtitlesStore.get(customActionRequestAtom)).toMatchObject({
      actionId: "default-dictionary",
      selectionText: "patience",
      cleanSelection: "patience",
      contextText: "I'm running out of patience.\n\n我快没耐心了。",
      surface: "video_subtitles",
      rerunNonce: 0,
    })
  })

  it("reads the word aloud in the track's language, with its cue around it", () => {
    subtitlesStore.set(sourceLanguageAtom, "es")
    showCue("No me queda paciencia.", "我没耐心了。")

    subtitlesStore.set(lookUpAtom, indexOf("paciencia"))

    expect(subtitlesStore.get(customActionRequestAtom)?.readAloud).toMatchObject({
      text: "paciencia",
      origin: { language: "es", paragraph: "No me queda paciencia.", pageLanguage: null },
    })
  })

  it("never reads the word in the page's language, even when the track's is unknown", () => {
    subtitlesStore.set(sourceLanguageAtom, null)
    showCue("No me queda paciencia.", "我没耐心了。")

    subtitlesStore.set(lookUpAtom, indexOf("paciencia"))

    expect(subtitlesStore.get(customActionRequestAtom)?.readAloud?.origin).toEqual({
      language: null,
      paragraph: "No me queda paciencia.",
      pageLanguage: null,
    })
  })

  it("uses only the cue as context while its translation has not arrived", () => {
    showCue("I'm running out of patience.")

    subtitlesStore.set(lookUpAtom, indexOf("patience"))

    expect(subtitlesStore.get(customActionRequestAtom)).toMatchObject({
      contextText: "I'm running out of patience.",
    })
  })

  it("sends the line once when its translation is the same text", () => {
    showCue("I'm running out of patience.", "I'm running out of patience.")

    subtitlesStore.set(lookUpAtom, indexOf("patience"))

    expect(subtitlesStore.get(customActionRequestAtom)).toMatchObject({
      contextText: "I'm running out of patience.",
    })
  })

  it("has the whole sentence as context where the line on screen is a part of it", () => {
    const [before, first, second, last] = [
      { text: "Before it.", start: 0, end: 1000 },
      { text: "Although the far side", start: 1000, end: 2000, isContinued: true as const },
      { text: "is never seen from Earth,", start: 2000, end: 3000, isContinued: true as const },
      { text: "we have maps of it.", start: 3000, end: 4000 },
    ]
    const sentence = "Although the far side is never seen from Earth, we have maps of it."
    const translated = [
      { ...first, translation: "虽然月球背面" },
      { ...second, translation: "从地球上看不到，" },
    ]
    subtitlesStore.set(sourceTrackAtom, [before, first, second, last])
    subtitlesStore.set(translatedTrackAtom, translated)
    subtitlesStore.set(currentSubtitleAtom, translated[1]!)

    subtitlesStore.set(lookUpAtom, indexOf("Earth"))
    expect(subtitlesStore.get(customActionRequestAtom)).toMatchObject({
      selectionText: "Earth",
      contextText: sentence,
      readAloud: { origin: { paragraph: sentence } },
    })

    // Half a translation would be taken for all of it, so it goes along once all of it is there.
    subtitlesStore.set(translatedTrackAtom, [
      ...translated,
      { ...last, translation: "我们有它的地图。" },
    ])
    subtitlesStore.set(lookUpAtom, indexOf("Earth"))
    expect(subtitlesStore.get(customActionRequestAtom)?.contextText).toBe(
      `${sentence}\n\n虽然月球背面从地球上看不到，我们有它的地图。`,
    )
  })

  it("closes the lookup on null, and on a place that holds no word", () => {
    showCue("I'm running out of patience.")
    subtitlesStore.set(lookUpAtom, indexOf("out"))

    subtitlesStore.set(lookUpAtom, indexOf(" "))
    expect(subtitlesStore.get(wordLookupAtom)).toBeNull()

    subtitlesStore.set(lookUpAtom, indexOf("out"))
    subtitlesStore.set(lookUpAtom, null)
    expect(subtitlesStore.get(wordLookupAtom)).toBeNull()
    expect(subtitlesStore.get(customActionRequestAtom)).toBeNull()
  })
})
