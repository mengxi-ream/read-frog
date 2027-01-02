import { atom } from "jotai"
import { customActionRequestAtom } from "@/components/custom-action/atoms"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configAtom } from "@/utils/atoms/config"
import { resolveWordLookupAction } from "@/utils/custom-actions"
import { DOCUMENT_PAGE_SOURCE } from "@/utils/page-source"
import { isSameLine } from "@/utils/subtitles/line-key"
import { findSentenceLines } from "@/utils/subtitles/processor/caption-lines"
import { getSeparatorBetween, segmentWords } from "@/utils/subtitles/segment-words"
import {
  displaySubtitleAtom,
  sourceLanguageAtom,
  sourceTrackAtom,
  translatedTrackAtom,
} from "../atoms"

/** The word being looked up, by its place in the cue's tokens. The only lookup state. */
export const wordLookupAtom = atom<{ cueStart: number; index: number } | null>(null)

/** Whether the pointer is over the subtitles. */
export const subtitlesHoveredAtom = atom(false)

/**
 * Whether the subtitles hold still, while the pointer is on them or a lookup is
 * open: the box stays where it is. Whether the video pauses too is up to
 * `useHoldPlayback`, which also weighs the pause-on-hover setting.
 */
export const subtitlesHeldAtom = atom(
  (get) => get(subtitlesHoveredAtom) || get(wordLookupAtom) !== null,
)

/** The cue on screen, cut into words and the text between them. */
export const subtitleTokensAtom = atom((get) =>
  segmentWords(get(displaySubtitleAtom)?.text ?? "", get(sourceLanguageAtom) ?? undefined),
)

interface Sentence {
  text: string
  /** Absent until each of its lines has one. */
  translation?: string
}

const joinTexts = (texts: string[]) =>
  texts.reduce((joined, text) => joined + getSeparatorBetween(joined, text) + text)

/** The whole sentence of the line on screen, which a long one shows only a part of. */
export const sentenceAtom = atom((get): Sentence | null => {
  const line = get(displaySubtitleAtom)
  if (!line) return null
  const lines = findSentenceLines(get(sourceTrackAtom), line)
  if (lines.length === 1) return line
  const translated = get(translatedTrackAtom)
  const translations = lines.flatMap(
    (part) => translated.find((other) => isSameLine(other, part))?.translation ?? [],
  )
  return {
    text: joinTexts(lines.map((part) => part.text)),
    translation: translations.length === lines.length ? joinTexts(translations) : undefined,
  }
})

let nextSessionKey = 0

/**
 * The one way in: looks up the word at `index` in the cue on screen, or closes
 * the lookup with `null`. Also hands the shared AI action card the action
 * picked for word lookups in settings.
 */
export const lookUpAtom = atom(null, (get, set, index: number | null) => {
  const cue = get(displaySubtitleAtom)
  const sentence = get(sentenceAtom)
  const word = index === null ? undefined : get(subtitleTokensAtom)[index]
  const action = resolveWordLookupAction(get(configAtom))
  if (!cue || !sentence || index === null || !word?.isWord || action.enabled === false) {
    set(wordLookupAtom, null)
    set(customActionRequestAtom, null)
    return
  }

  nextSessionKey += 1
  set(wordLookupAtom, { cueStart: cue.start, index })
  set(customActionRequestAtom, {
    actionId: action.id,
    selectionText: word.text,
    cleanSelection: word.text,
    // The sentence and its translation, so the card translates it the same way
    // the subtitles do. A translation equal to the sentence (same-language
    // passthrough) is left out, as the subtitles and transcript do.
    contextText: [sentence.text, sentence.translation !== sentence.text && sentence.translation]
      .filter(Boolean)
      .join("\n\n"),
    page: DOCUMENT_PAGE_SOURCE,
    surface: ANALYTICS_SURFACE.VIDEO_SUBTITLES,
    // The card reads the video, its link and playing time, when a save starts
    // (WordLookupCard), where the platform's player can be reached.
    noteOrigin: null,
    readAloud: {
      key: `subtitle-word:${nextSessionKey}`,
      text: word.text,
      // The video's words: the page's language says nothing about them.
      origin: { language: get(sourceLanguageAtom), paragraph: sentence.text, pageLanguage: null },
    },
    sessionKey: nextSessionKey,
    rerunNonce: 0,
  })
})
