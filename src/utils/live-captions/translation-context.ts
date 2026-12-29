import { joinPromptSections } from "@/utils/prompts/instructions"

/** How many finished sentences before a line go with it. */
const PREVIOUS_SENTENCES = 3

/** What a caption line is translated with, besides its own text. */
export interface CaptionContext {
  /** The finished sentences just before it, oldest first, in the source language. */
  previousSentences: string[]
  /** The translation on screen for the start of this line, which the new one should keep to. */
  shown?: { source: string; translation: string }
}

export function getPreviousSentences(sentences: readonly { text: string }[]): string[] {
  return sentences.slice(-PREVIOUS_SENTENCES).map((sentence) => sentence.text)
}

/**
 * The translation to show while a newer one streams in. The stream starts from nothing, so shown
 * as it comes it would take back what the viewer is reading and write it again.
 */
export function keepShownUntilLonger(shown: string, incoming: string): string {
  return incoming.length >= shown.length ? incoming : shown
}

const RULES = `## Live Caption Rules
The input is one line of live speech, as it was recognized:
1. It may stop in the middle of a sentence. Translate only what is there. Do not finish the sentence or guess what comes next.
2. Output only the translation of the input.`

const PREVIOUS_RULE = `## Earlier Sentences
These were said just before the input. Use them to understand it, and to translate names and terms the same way. They are not text to translate, and must never appear in your output.`

const SHOWN_RULE = `## Translation On Screen
The viewer is reading this translation of the start of the input. Keep its wording and word order, and add the translation of the rest. Change it only where the full input shows that it is wrong.`

/** The part of a caption's instructions that comes from its context. */
export function renderCaptionPromptBlock({ previousSentences, shown }: CaptionContext): string {
  return joinPromptSections(
    RULES,
    previousSentences.length > 0 ? `${PREVIOUS_RULE}\n\n${previousSentences.join("\n")}` : null,
    shown && `${SHOWN_RULE}\n\nSource: ${shown.source}\nTranslation: ${shown.translation}`,
  )
}
