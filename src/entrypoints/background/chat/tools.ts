import type { JSONSchema7, ToolSet } from "ai"
import type { ToolEffect } from "@/utils/chat/permissions"
import type { ChatToolOutput } from "@/utils/chat/types"
import { dynamicTool, jsonSchema } from "ai"
import { STOPPED_CALL_NOTE } from "@/utils/chat/endings"
import { toToolArguments } from "@/utils/chat/tool-input"
import { toToolModelOutput } from "@/utils/chat/tool-output"

/**
 * One tool a Chat turn gives its model, wherever it runs. A tool never
 * throws for what the model can be told: it returns the text of the failure
 * (`ChatToolOutput`), so the model reads the same text in the step that
 * follows a call and in every later one.
 */
export interface ChatToolEntry {
  name: string
  description: string
  /** The name the panel shows for a call, where the tool has one. */
  title?: string
  /** What a call does, which decides whether it waits for the user (`toolPermission`). */
  effect: ToolEffect
  inputSchema: JSONSchema7
  run: (
    args: Record<string, unknown>,
    options: { abortSignal?: AbortSignal },
  ) => Promise<ChatToolOutput>
}

/**
 * The tools as the AI SDK runs them. What is the same for every tool is done
 * here, once: a call's input is read as its arguments (`toToolArguments`),
 * its result is taken into the conversation as far as that has room
 * (`admit`, which is told whether the call only read), and the model reads
 * the result's text.
 *
 * A call that fails because the user stopped the turn is answered as one that
 * was stopped, whatever the tool made of its request being cut: that request
 * may have gone through, and the model is to check before it makes it again.
 */
export function toToolSet(
  entries: readonly ChatToolEntry[],
  admit: (output: ChatToolOutput, readOnly: boolean) => ChatToolOutput,
): ToolSet {
  const tools: ToolSet = {}
  for (const entry of entries) {
    tools[entry.name] = dynamicTool({
      description: entry.description,
      ...(entry.title !== undefined && { title: entry.title }),
      inputSchema: jsonSchema(entry.inputSchema),
      execute: async (input, { abortSignal }) => {
        try {
          const output = await entry.run(toToolArguments(input), { abortSignal })
          if (!(abortSignal?.aborted && output.isError)) {
            return admit(output, entry.effect === "read")
          }
        } catch (error) {
          if (!abortSignal?.aborted) throw error
        }
        return { text: STOPPED_CALL_NOTE, isError: true }
      },
      toModelOutput: toToolModelOutput,
    })
  }
  return tools
}
