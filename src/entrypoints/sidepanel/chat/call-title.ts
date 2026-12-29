import type { DynamicToolUIPart, ToolUIPart } from "ai"
import { getToolName } from "ai"
import { chatToolTitle } from "@/utils/chat/tool-titles"
import { i18n } from "@/utils/i18n"

/**
 * A tool call as the AI SDK keeps it. Every call of a turn's own tools is the
 * first; the second is a call to a name the model made up, from a provider
 * that streamed the call's input.
 */
export type ToolCallPart = DynamicToolUIPart | ToolUIPart

function countOf(input: Record<string, unknown>, key: string): number {
  const value = input[key]
  return Array.isArray(value) ? value.length : 0
}

function notesTitle(action: "deleteNotes" | "updateNotes" | "createNotes", count: number) {
  return i18n.t(
    count === 1 ? `sidePanel.chat.approval.${action}One` : `sidePanel.chat.approval.${action}Other`,
    [count],
  )
}

/**
 * What a call that waits for the user would do, as its card says it: from the
 * call's own arguments, never from what the model wrote about it.
 */
export function callTitle(part: ToolCallPart): string {
  const name = getToolName(part)
  const input = (part.input ?? {}) as Record<string, unknown>
  switch (name) {
    case "delete_notes":
      return notesTitle("deleteNotes", countOf(input, "ids"))
    case "update_notes":
      return notesTitle("updateNotes", countOf(input, "rows"))
    case "create_notes":
      return notesTitle("createNotes", countOf(input, "rows"))
    case "set_card_suspended":
      return i18n.t(
        input.enabled === false
          ? "sidePanel.chat.approval.resumeCard"
          : "sidePanel.chat.approval.suspendCard",
      )
    default:
      return chatToolTitle(name, part.title)
  }
}
