import type { ChatToolOutput } from "./types"
import { estimateTokens, truncateToTokens } from "./tokens"

/**
 * What the model reads of a tool's result: its text, as a failure when the
 * tool said so. Every Chat tool returns a `ChatToolOutput` and never throws,
 * so the model reads the same text in the step that follows a call and in
 * every later one.
 */
export function toToolModelOutput({ output }: { output: unknown }) {
  const { text, isError } = output as ChatToolOutput
  return isError
    ? { type: "error-text" as const, value: text }
    : { type: "text" as const, value: text }
}

// What a turn has read stays with it until it has answered, so a turn can
// read no more than a step carries. The user's next message makes room: the
// results this turn answered from are then left out.
const NO_ROOM_NOTE =
  "There is no room left in this answer for this result. Answer from what you have read so far, say what you did not get to, and tell the user that they can ask you to go on."
const ALMOST_FULL_NOTE =
  "\n[…cut: this answer has no room for the rest. Answer from what you have read so far, say what you did not get to, and tell the user that they can ask you to go on.]"
/** Below this much of it a result says nothing. */
const LEAST_RESULT_TOKENS = 130

/**
 * Takes a step's tool results into the conversation as far as it has room,
 * `room` tokens as `estimateTokens` counts them: a result past it is cut to
 * what is left and says so, and one that finds next to none left is replaced
 * by a line telling the model to answer from what it has. So the next step
 * can always be sent, and the model is told when it has read all that one
 * answer holds.
 *
 * Only what a call read is cut. What a call that may have changed something
 * answered is taken whole whatever room there is: the model has to read what
 * its call did, or it makes the call again.
 */
export function admitToolOutputs(
  room: number,
): (output: ChatToolOutput, readOnly: boolean) => ChatToolOutput {
  let left = room
  return (output, readOnly) => {
    const tokens = estimateTokens(output.text)
    if (tokens <= left || !readOnly) {
      left = Math.max(0, left - tokens)
      return output
    }
    const kept = left - estimateTokens(ALMOST_FULL_NOTE)
    left = 0
    return kept < LEAST_RESULT_TOKENS
      ? { text: NO_ROOM_NOTE, isError: true }
      : { ...output, text: `${truncateToTokens(output.text, kept)}${ALMOST_FULL_NOTE}` }
  }
}
