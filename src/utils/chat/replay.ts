import type { ChatUIMessage, ChatUIMessageChunk } from "./types"
import { getToolName, isToolUIPart } from "ai"

type Part = ChatUIMessage["parts"][number]
type ToolPart = Extract<Part, { toolCallId: string }>

function toolChunks(part: ToolPart): ChatUIMessageChunk[] {
  const { toolCallId, approval } = part
  const chunks: ChatUIMessageChunk[] = [
    {
      type: "tool-input-available",
      toolCallId,
      toolName: getToolName(part),
      input: part.input,
      ...(part.type === "dynamic-tool" && { dynamic: true }),
      ...(part.title !== undefined && { title: part.title }),
    },
  ]
  if (approval) {
    chunks.push({
      type: "tool-approval-request",
      approvalId: approval.id,
      toolCallId,
      ...(approval.descriptor !== undefined && { approvalDescriptor: approval.descriptor }),
    })
    if (approval.approved !== undefined) {
      chunks.push({
        type: "tool-approval-response",
        approvalId: approval.id,
        approved: approval.approved,
        ...(approval.reason !== undefined && { reason: approval.reason }),
      })
    }
  }
  switch (part.state) {
    case "output-available":
      chunks.push({ type: "tool-output-available", toolCallId, output: part.output })
      break
    case "output-error":
      chunks.push({ type: "tool-output-error", toolCallId, errorText: part.errorText })
      break
    case "output-denied":
      chunks.push({ type: "tool-output-denied", toolCallId })
      break
    default:
      break
  }
  return chunks
}

/**
 * The chunks that write `parts` into an answer from nothing, for a turn that
 * goes on in an answer already begun. The panel starts a resumed turn's
 * answer anew from its first `start` (`resumeStreamIsReplay`), and a panel
 * that attaches later is replayed the turn from there: either way it is given
 * the answer as it stood before what the turn adds. Only what the panel draws
 * is sent; what a provider attached to the parts stays in the background.
 */
export function chunksOfAnswer(parts: readonly Part[]): ChatUIMessageChunk[] {
  const chunks: ChatUIMessageChunk[] = []
  let inStep = false
  parts.forEach((part, index) => {
    const id = `kept-${index}`
    if (isToolUIPart(part)) {
      chunks.push(...toolChunks(part))
      return
    }
    switch (part.type) {
      case "step-start":
        if (inStep) chunks.push({ type: "finish-step" })
        chunks.push({ type: "start-step" })
        inStep = true
        break
      case "text":
        chunks.push(
          { type: "text-start", id },
          { type: "text-delta", id, delta: part.text },
          { type: "text-end", id },
        )
        break
      case "reasoning": {
        // The panel keeps a reasoning part's id: it is given the same one.
        const reasoningId = part.id ?? id
        chunks.push(
          { type: "reasoning-start", id: reasoningId },
          { type: "reasoning-delta", id: reasoningId, delta: part.text },
          { type: "reasoning-end", id: reasoningId },
        )
        break
      }
      case "data-compaction":
        chunks.push({ type: "data-compaction", id: part.id, data: part.data })
        break
      default:
        // Chat's answers have no other kind of part.
        break
    }
  })
  if (inStep) chunks.push({ type: "finish-step" })
  return chunks
}
