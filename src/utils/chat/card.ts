import type { ChatActionSubject, ChatCard, ChatCardRun } from "./types"
import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"

/**
 * What a user's run of a selection toolbar card says to the model: what they
 * asked the card for. The text they ran it on goes with it as their selection.
 *
 * Of an action, it also says whose answer follows. Taking it for its own,
 * Claude Haiku 5.5 met "no memory tips, please" by writing the answer again
 * without them, and the action stayed as it was.
 */
export function cardRunText(run: ChatCardRun): string {
  return run.source.kind === "translation"
    ? `Translate the selected text into ${LANGUAGE_ENGLISH_NAMES[run.targetCode]}.`
    : `Run my "${run.name}" action on the selected text. The answer that follows is from the action's own AI: when I want it to be different, I want the action changed.`
}

/** What opening Chat for an AI action says to the model, before what the user typed about it. */
export function actionSubjectText(subject: ChatActionSubject): string {
  return subject.kind === "new"
    ? "I want a new AI action:"
    : `I want my "${subject.name}" action changed:`
}

/**
 * A card's answer as text: the translation, or each field the action filled
 * on a line of its own. The model reads it as the answer to the user's run of
 * the card (`cardRunText`), and Copy copies it.
 */
export function cardAnswerText({ answer }: Pick<ChatCard, "answer">): string {
  if (typeof answer === "string") return answer
  return Object.entries(answer)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("\n")
}
