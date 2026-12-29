import type { ModelMessage, ToolModelMessage } from "ai"
import { mapToolResults } from "ai"
import { sha256 } from "js-sha256"
import { estimateTokens } from "./tokens"

/**
 * A provider that keeps a prompt cache reads back what it saw before, and
 * Claude ties each thinking block to everything that came before it, refusing
 * a request whose earlier messages changed under one ("bound to a different
 * conversation"). So wherever the messages a model is given differ from what
 * it was given before, what the provider tied to them is left out as well
 * (`stripProviderState`).
 */

/**
 * What stands for a tool result that is left out. The system prompt says what
 * it means (`chatSystemPrompt`).
 *
 * Claude Haiku 5.5 was tried on other ways. A result cut to its first part it
 * took for all it had ever been given: it took back what it had answered from
 * the rest, and wrote that into the summary. A line of our own saying the
 * result had been taken out it took for what the tool had answered. These are
 * the words Claude's own tools leave for a cleared result.
 *
 * The prompt also says that the model can no longer tell what a cleared
 * result held. Told only that its answers from one stand, it took back in 3
 * of 7 runs what an answer had said from a page's outline, which it no
 * longer saw; told this as well, in 1 of 17.
 */
export const CLEARED_RESULT_NOTE = "[Old tool result content cleared]"

/**
 * What a summary begins with, where it stands for the start of a conversation.
 * The system prompt says what it means (`chatSystemPrompt`): without that,
 * Claude Haiku 5.5 took the messages after a summary for the whole
 * conversation in 7 of 16 answers, and named the first of them when asked what
 * the user had asked for first.
 */
export const SUMMARY_MARK = "[Summary of the conversation so far]"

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
 * only from the model that wrote them. An item id without the reasoning item
 * it came with is refused too, which is why all of it goes together.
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

function leaveOutIfLarge(output: ToolResultOutput, maxTokens: number): ToolResultOutput {
  const text = outputText(output)
  if (text === null || estimateTokens(text) <= maxTokens) return output
  return output.type === "error-text" || output.type === "error-json"
    ? { type: "error-text", value: CLEARED_RESULT_NOTE }
    : { type: "text", value: CLEARED_RESULT_NOTE }
}

/**
 * The messages without each tool result of more than `maxTokens`, as
 * `estimateTokens` counts them: a line stands in its place.
 */
export function leaveOutLargeToolResults(
  messages: readonly ModelMessage[],
  maxTokens: number,
): ModelMessage[] {
  // A result inside an answer came from a provider's own tool, which the
  // provider reads back only in its own JSON shape (Anthropic drops any other
  // with a warning). Only the results of Read Frog's tools are cleared.
  return mapToolResults(messages, ({ role, output }) =>
    role === "tool" ? leaveOutIfLarge(output, maxTokens) : undefined,
  )
}

/**
 * Names what a provider's state is tied to besides the messages: the model,
 * the system prompt and the tools. An answer is kept with the one it was
 * written under, and its reasoning goes back to the model only in a turn that
 * has the same (`projectContext`).
 */
export function contextFingerprint(parts: {
  model: string
  system: string
  tools: unknown
}): string {
  return sha256(JSON.stringify([parts.model, parts.system, parts.tools]))
}
