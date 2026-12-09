import type { LanguageModel, LanguageModelMiddleware } from "ai"
import { wrapLanguageModel } from "ai"

type LanguageModelV4 = Extract<LanguageModel, { specificationVersion: "v4" }>
type PromptMessage = Parameters<LanguageModelV4["doStream"]>[0]["prompt"][number]

/**
 * A tool's name as a request may carry it: letters, digits, `_` and `-`, 64 at
 * most. The tools' own names are such. A model's call is not always to one of
 * them (`functions.read_page`, `multi_tool_use.parallel`): the AI SDK answers
 * such a call with an error for the model to read, and keeps both in the
 * conversation under the name the model used. Sent as it is, the name has a
 * Built-in AI step refused, and OpenAI's chat completions, behind most of the
 * user's own gateways, refuse the request, for that step and every one after
 * it; left out, the model would not learn what it did wrong.
 */
export function sendableToolName(name: string): string {
  return (name.replace(/[^\w-]/g, "_") || "_").slice(0, 64)
}

function withSendableToolNamesIn(message: PromptMessage): PromptMessage {
  if (message.role !== "assistant" && message.role !== "tool") return message
  let renamed = false
  const content = message.content.map((part) => {
    if (part.type !== "tool-call" && part.type !== "tool-result") return part
    const toolName = sendableToolName(part.toolName)
    if (toolName === part.toolName) return part
    renamed = true
    return { ...part, toolName }
  })
  return renamed ? ({ ...message, content } as PromptMessage) : message
}

const sendableToolNames: LanguageModelMiddleware = {
  specificationVersion: "v4",
  transformParams: async ({ params }) => ({
    ...params,
    prompt: params.prompt.map(withSendableToolNamesIn),
  }),
}

/**
 * One of the user's own models, sent every tool call of the conversation
 * under a name its provider takes (`sendableToolName`). Only what is sent
 * changes: the conversation keeps the name the model used, and so does the
 * error that answers the call.
 */
export function withSendableToolNames(model: Exclude<LanguageModel, string>): LanguageModelV4 {
  return wrapLanguageModel({ model, middleware: sendableToolNames })
}
