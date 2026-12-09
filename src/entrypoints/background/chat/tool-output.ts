import type { ChatToolOutput } from "@/utils/chat/types"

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
