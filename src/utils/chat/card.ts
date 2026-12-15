import type { ChatCard, ChatCardRun } from "./types"
import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"

/**
 * What a user's run of a selection toolbar card says to the model: what they
 * asked the card for. The text they ran it on goes with it as their selection.
 */
export function cardRunText(run: ChatCardRun): string {
  return run.source.kind === "translation"
    ? `Translate the selected text into ${LANGUAGE_ENGLISH_NAMES[run.targetCode]}.`
    : `Run the "${run.name}" action on the selected text.`
}

/**
 * A card's answer as text: the translation, or each field the action filled
 * on a line of its own. The model reads it as its own answer, and Copy copies it.
 */
export function cardAnswerText(card: ChatCard): string {
  if (typeof card.answer === "string") return card.answer
  return Object.entries(card.answer)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("\n")
}
