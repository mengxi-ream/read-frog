import type { ResultRoom } from "./budget"
import type { ChatToolOutput } from "./types"
import { truncateText } from "@/utils/truncate-text"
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

/** A result's characters as a step counts them: what the model is given of it, as JSON. */
function countedChars(output: ChatToolOutput): number {
  return JSON.stringify(toToolModelOutput({ output })).length
}

/** The beginning of `text` that comes to no more than `room`, in tokens and in characters. */
function beginningWithin(text: string, room: ResultRoom): string {
  let beginning = truncateToTokens(text, room.tokens)
  // JSON writes a line break, a quote and some others as two characters or more.
  for (;;) {
    const chars = countedChars({ text: beginning })
    if (chars <= room.chars || beginning === "") return beginning
    beginning = truncateText(
      beginning,
      Math.floor((beginning.length * Math.max(0, room.chars)) / chars) - 1,
    )
  }
}

/**
 * Takes a step's tool results into the conversation as far as it has room
 * (`roomLeft`): a result past it is cut to what is left and says so, and one
 * that finds next to none left is replaced by a line telling the model to
 * answer from what it has. So the next step can always be sent, and the model
 * is told when it has read all that one answer holds.
 *
 * Only what a call read is cut. What a call that may have changed something
 * answered is taken whole whatever room there is: the model has to read what
 * its call did, or it makes the call again.
 */
export function admitToolOutputs(
  room: ResultRoom,
): (output: ChatToolOutput, readOnly: boolean) => ChatToolOutput {
  let left = room
  return (output, readOnly) => {
    const takes = { tokens: estimateTokens(output.text), chars: countedChars(output) }
    if (!readOnly || (takes.tokens <= left.tokens && takes.chars <= left.chars)) {
      left = {
        tokens: Math.max(0, left.tokens - takes.tokens),
        chars: Math.max(0, left.chars - takes.chars),
      }
      return output
    }
    const beginning = beginningWithin(output.text, {
      tokens: left.tokens - estimateTokens(ALMOST_FULL_NOTE),
      chars: left.chars - countedChars({ text: ALMOST_FULL_NOTE }),
    })
    left = { tokens: 0, chars: 0 }
    return estimateTokens(beginning) < LEAST_RESULT_TOKENS
      ? { text: NO_ROOM_NOTE, isError: true }
      : { ...output, text: `${beginning}${ALMOST_FULL_NOTE}` }
  }
}
