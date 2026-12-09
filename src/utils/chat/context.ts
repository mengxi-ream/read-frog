import type { ModelMessage, ToolModelMessage } from "ai"
import { sha256 } from "js-sha256"
import { truncateToTokens } from "./tokens"

/**
 * The model's side of a conversation is kept as the messages it was given and
 * answered with (`ModelMessage`), apart from the transcript the panel shows.
 * A step adds to its end and leaves what is before as it was: a provider that
 * keeps a prompt cache reads back what it saw before, and Claude ties each
 * thinking block to everything that came before it, refusing a request whose
 * earlier messages changed under one ("bound to a different conversation").
 * So whatever does rewrite earlier messages, to compact a conversation or to
 * fit a step, also drops what the provider tied to them (`stripProviderState`).
 */

const CLIPPED_NOTE = "\n[…cut to save space. Run the tool again if you need the rest.]"

type ToolResultPart = Extract<ToolModelMessage["content"][number], { type: "tool-result" }>
type ToolResultOutput = ToolResultPart["output"]

const PROVIDER_STATE_PARTS: ReadonlySet<string> = new Set(["reasoning", "reasoning-file", "custom"])

function withoutProviderOptions<T extends object>(value: T): T {
  if (!("providerOptions" in value)) return value
  const { providerOptions: _providerOptions, ...rest } = value as T & { providerOptions?: unknown }
  return rest as T
}

/**
 * The messages without what a provider attached to its own answers: reasoning,
 * a provider's own content parts (`custom`, such as the Anthropic provider's
 * record of each response), and every `providerOptions` (thinking signatures,
 * OpenAI's stored item ids, Gemini's thought signatures). A provider takes its
 * answers back with these only while every earlier message is as it was, and
 * only from the model that wrote them, so they go whenever the history is
 * rewritten or the model, the tools or the system prompt change. An item id
 * without the reasoning item it came with is refused too, which is why all of
 * it goes together.
 */
export function stripProviderState(messages: readonly ModelMessage[]): ModelMessage[] {
  const stripped: ModelMessage[] = []
  for (const message of messages) {
    const bare = withoutProviderOptions(message)
    if (typeof bare.content === "string") {
      stripped.push(bare)
      continue
    }
    if (bare.role === "assistant") {
      const content = bare.content
        .filter((part) => !PROVIDER_STATE_PARTS.has(part.type))
        .map(withoutProviderOptions)
      // An answer that was only reasoning leaves nothing to send.
      if (content.length > 0) stripped.push({ ...bare, content })
      continue
    }
    stripped.push({
      ...bare,
      content: bare.content.map(withoutProviderOptions),
    } as ModelMessage)
  }
  return stripped
}

function outputText(output: ToolResultOutput): string | null {
  switch (output.type) {
    case "text":
    case "error-text":
      return output.value
    case "json":
    case "error-json":
      return JSON.stringify(output.value) ?? ""
    case "content":
      return output.value.map((part) => (part.type === "text" ? part.text : "")).join("\n")
    default:
      return null
  }
}

function clipOutput(output: ToolResultOutput, maxTokens: number): ToolResultOutput {
  const text = outputText(output)
  if (text === null) return output
  const kept = truncateToTokens(text, maxTokens)
  if (kept.length === text.length) return output
  const clipped = `${kept}${CLIPPED_NOTE}`
  return output.type === "error-text" || output.type === "error-json"
    ? { type: "error-text", value: clipped }
    : { type: "text", value: clipped }
}

/**
 * The messages with each tool result of more than `maxTokens`, as
 * `estimateTokens` counts them, cut to that. With `keepLastToolMessage`, the
 * results of the step that just ran stay whole: the model has not read them
 * yet.
 */
export function clipToolResults(
  messages: readonly ModelMessage[],
  maxTokens: number,
  options: { keepLastToolMessage?: boolean } = {},
): ModelMessage[] {
  const lastToolIndex = options.keepLastToolMessage
    ? messages.findLastIndex((message) => message.role === "tool")
    : -1
  return messages.map((message, index) => {
    if (message.role !== "tool" || index === lastToolIndex) return message
    return {
      ...message,
      content: message.content.map((part) =>
        part.type === "tool-result"
          ? { ...part, output: clipOutput(part.output, maxTokens) }
          : part,
      ),
    }
  })
}

/** Whether a tool result in the messages was cut short (`clipToolResults`). */
export function hasClippedToolResult(messages: readonly ModelMessage[]): boolean {
  return messages.some(
    (message) =>
      message.role === "tool" &&
      message.content.some(
        (part) =>
          part.type === "tool-result" && outputText(part.output)?.endsWith(CLIPPED_NOTE) === true,
      ),
  )
}

/** The conversation up to and including the user's last message, for answering it again. */
export function truncateAfterLastUser(messages: readonly ModelMessage[]): ModelMessage[] {
  const index = messages.findLastIndex((message) => message.role === "user")
  return index === -1 ? [...messages] : messages.slice(0, index + 1)
}

/**
 * Whether the messages hold a tool call that nothing answers. A provider
 * refuses a conversation with one, so a step that leaves one cannot be kept.
 */
export function hasUnansweredToolCall(messages: readonly ModelMessage[]): boolean {
  const unanswered = new Set<string>()
  for (const message of messages) {
    if (typeof message.content === "string") continue
    for (const part of message.content) {
      if (part.type === "tool-call") unanswered.add(part.toolCallId)
      else if (part.type === "tool-result") unanswered.delete(part.toolCallId)
    }
  }
  return unanswered.size > 0
}

/** A tool call of a step that has not finished. */
export interface OpenToolCall {
  toolCallId: string
  toolName: string
  input: unknown
  /** What the call returned, as the model reads it; missing while it runs. */
  output?: ToolResultOutput
}

/** What a step has written and called so far. */
export interface OpenStep {
  text: string
  calls: OpenToolCall[]
}

const STOPPED_CALL_NOTE =
  "The user stopped the answer before this call finished. If it changes anything, it may or may not have taken effect: check before making it again."
const STOPPED_ANSWER_NOTE = "(The user stopped this answer here.)"
const UNFINISHED_ANSWER_NOTE = "(This answer ended here, before it was finished.)"

/** The messages with a line of the model's own after tool results they end on. */
function endToolResults(messages: readonly ModelMessage[], note: string): ModelMessage[] {
  return messages.at(-1)?.role === "tool"
    ? [...messages, { role: "assistant", content: [{ type: "text", text: note }] }]
    : [...messages]
}

/**
 * The conversation after the user stopped an answer. What the step that was
 * running had done is added, so the model knows what the user read and what
 * its tools did: a note that was saved stays saved. A call still running gets
 * a result that says so, since every call needs one. No thinking: a block cut
 * short has no signature.
 *
 * Tool results are followed by a line that ends the turn, whether they are the
 * stopped step's or those of the step before, when the stop came before the
 * next one had written anything. Left on its tool results, the turn reads as
 * one that is still running: sent the user's next message after it, GPT-6 Luna
 * went on reading the page in place of answering.
 */
export function endStoppedTurn(
  messages: readonly ModelMessage[],
  step: OpenStep | null,
): ModelMessage[] {
  const ended = [...messages]
  const text = step?.text.trim() ? [{ type: "text" as const, text: step.text }] : []
  const calls = step?.calls ?? []

  if (calls.length > 0) {
    ended.push(
      {
        role: "assistant",
        content: [
          ...text,
          ...calls.map((call) => ({
            type: "tool-call" as const,
            toolCallId: call.toolCallId,
            toolName: call.toolName,
            // A call whose input could not be read as JSON: providers take an object only.
            input: typeof call.input === "object" && call.input !== null ? call.input : {},
          })),
        ],
      },
      {
        role: "tool",
        content: calls.map((call) => ({
          type: "tool-result" as const,
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          output: call.output ?? { type: "error-text", value: STOPPED_CALL_NOTE },
        })),
      },
    )
  } else if (text.length > 0) {
    ended.push({ role: "assistant", content: text })
  }

  return endToolResults(ended, STOPPED_ANSWER_NOTE)
}

/**
 * The conversation as the user's next message finds it. An answer that failed
 * after its tools had run, or that took every step a turn may, left their
 * results at its end, where trying again goes on from them. A new message is
 * not that: after tool results it would reach the model as part of the answer
 * still running (see `endStoppedTurn`), so the answer is ended first.
 */
export function endUnfinishedTurn(messages: readonly ModelMessage[]): ModelMessage[] {
  return endToolResults(messages, UNFINISHED_ANSWER_NOTE)
}

/**
 * Names what a provider's state is tied to besides the messages: the model,
 * the system prompt and the tools. While it stays the same, a conversation's
 * reasoning goes back with it; once it changes, `stripProviderState` first.
 */
export function contextFingerprint(parts: {
  model: string
  system: string
  tools: unknown
}): string {
  return sha256(JSON.stringify([parts.model, parts.system, parts.tools]))
}
