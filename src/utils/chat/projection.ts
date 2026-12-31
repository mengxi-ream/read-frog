import type { ModelMessage, ToolSet, UserModelMessage } from "ai"
import type { ChatImageLeftOut, ChatStepImage } from "./images"
import type { UserContentPart } from "./page-context"
import type { ChatCompactionData, ChatImageData, ChatUIMessage } from "./types"
import { convertToModelMessages, dynamicTool, getToolName, isToolUIPart, jsonSchema } from "ai"
import { cardAnswerText } from "./card"
import { leaveOutLargeToolResults, stripProviderState, SUMMARY_MARK } from "./context"
import { DECLINED_CALL_NOTE } from "./endings"
import { LEFT_OUT_IMAGE_NOTES } from "./images"
import { toUserModelMessage } from "./page-context"
import { sendableToolName } from "./tool-names"
import { toToolModelOutput } from "./tool-output"

/**
 * A conversation is kept once, as the messages the panel shows. What a model
 * step is sent is worked out from them here, each time, and kept nowhere: the
 * same messages give the same request, so a step adds to the end of what the
 * step before was sent and a provider's prompt cache reads the rest back.
 *
 * Everything the model is given differently from what the panel shows is a
 * rule of this file:
 * - a summary stands for the messages before it (`ChatCompactionData`);
 * - a large tool result of a turn before the one a record was written in is
 *   left out, a line in its place, and so is an image of such a turn;
 * - an image is left out, a line in its place, for a model that reads none,
 *   after a record that has the conversation go on without its images, and
 *   when it is no longer kept;
 * - what a provider attached to its answers goes back only while nothing
 *   before it has changed, and only to what wrote it (`contextFingerprint`);
 * - an answer that did not end is closed with a line saying so before the
 *   user's next message;
 * - a call the user did not allow is a call that failed with
 *   `DECLINED_CALL_NOTE`, and nothing of the user's decisions is sent besides;
 * - a selection toolbar card a question goes on from is its answer as text
 *   (`cardAnswerText`), and its run what the user asked of it (`cardRunText`);
 * - the AI action the user opened Chat for is what they want done with it, in
 *   words before their own (`actionSubjectText`);
 * - a tool call is sent under a name, and with an input, every provider takes.
 */

/**
 * The largest tool result still given once a record stands after it, in
 * tokens as `estimateTokens` counts them: some 2,000 characters of English.
 * It holds what most notebook tools answer, and no part of a page.
 */
export const KEPT_TOOL_RESULT_MAX_TOKENS = 650

const STOPPED_ANSWER_NOTE = "(The user stopped this answer here.)"
const UNFINISHED_ANSWER_NOTE = "(This answer ended here, before it was finished.)"

type Part = ChatUIMessage["parts"][number]
type CompactionRecord = Extract<Part, { type: "data-compaction" }> & {
  data: ChatCompactionData & { kind: NonNullable<ChatCompactionData["kind"]> }
}

/** A place in the conversation: a message, and a part of it. */
interface Place {
  message: number
  part: number
}

function isBefore(place: Place, other: Place | undefined): boolean {
  return (
    other !== undefined &&
    (place.message < other.message || (place.message === other.message && place.part < other.part))
  )
}

function isRecord(part: Part): part is CompactionRecord {
  return (
    part.type === "data-compaction" && part.data.state === "done" && part.data.kind !== undefined
  )
}

interface Records {
  /** The summary the model is given, and the first message it is still given after it. */
  summary?: { text: string; from: number }
  /** The large tool results, and the images, of the messages before this one are left out. */
  resultsLeftOutBefore?: number
  /** The images of the messages before this one are left out. */
  imagesLeftOutBefore?: number
  /** What a provider attached to its answers before this place is left out. */
  stateDroppedBefore?: Place
}

function readRecords(log: readonly ChatUIMessage[]): Records {
  const records: Records = {}
  let turnStart = 0
  log.forEach((message, index) => {
    if (message.role === "user") {
      turnStart = index
      return
    }
    message.parts.forEach((part, partIndex) => {
      if (!isRecord(part)) return
      // Whatever is rewritten before a provider's answer, the provider no
      // longer takes back what it tied to that answer.
      records.stateDroppedBefore = { message: index, part: partIndex }
      if (part.data.kind === "state") return
      if (part.data.kind === "images") {
        records.imagesLeftOutBefore = index
        return
      }
      // The turn the record was written in keeps its results: the model has
      // said nothing from them yet. Claude Haiku 5.5, finding one gone in the
      // middle of a turn, read the page again, and again.
      records.resultsLeftOutBefore = turnStart
      if (part.data.kind === "summary") {
        const from = log.findIndex((candidate) => candidate.id === part.data.keptFrom)
        records.summary = {
          text: part.data.summary ?? "",
          // The question being answered is always given as it was asked.
          from: from === -1 || from > turnStart ? turnStart : from,
        }
      }
    })
  })
  return records
}

function summaryMessage(text: string): UserModelMessage {
  return { role: "user", content: [{ type: "text", text: `${SUMMARY_MARK}\n${text.trim()}` }] }
}

// Every Chat tool's result is a `ChatToolOutput`, whichever tools the turn
// that reads it back has: a result of a tool the account no longer has, or of
// a name the model made up, is read the same way.
const READS_CHAT_OUTPUT = dynamicTool({
  inputSchema: jsonSchema({}),
  execute: async () => ({ text: "" }),
  toModelOutput: toToolModelOutput,
})

function outputReaders(log: readonly ChatUIMessage[]): ToolSet {
  // No prototype: a call can be to `constructor`.
  const tools = Object.create(null) as ToolSet
  for (const message of log) {
    for (const part of message.parts) {
      if (isToolUIPart(part)) tools[getToolName(part)] = READS_CHAT_OUTPUT
    }
  }
  return tools
}

/** An answer's parts as the pieces a place in it divides them into, each with where it starts. */
function piecesOf(
  message: ChatUIMessage,
  index: number,
  cut: Place | undefined,
): { place: Place; parts: Part[] }[] {
  const starts = cut?.message === index && cut.part > 0 ? [0, cut.part] : [0]
  return starts.map((start, position) => ({
    place: { message: index, part: start },
    parts: message.parts.slice(start, starts[position + 1]),
  }))
}

/**
 * The parts with the calls as plain calls and results. The AI SDK sends what
 * the user decided as parts of their own, which no provider takes, and runs
 * an allowed call it finds without a result: a call that waits, or that was
 * allowed and has not run, never ran, and goes.
 */
function withoutDecisions(parts: readonly Part[]): Part[] {
  return parts.flatMap((part): Part[] => {
    if (!isToolUIPart(part) || part.approval === undefined) return [part]
    switch (part.state) {
      case "approval-requested":
      case "approval-responded":
        return []
      case "output-denied": {
        const { approval, ...call } = part
        return [
          { ...call, state: "output-error", errorText: approval.reason ?? DECLINED_CALL_NOTE },
        ] as Part[]
      }
      default: {
        const { approval: _approval, ...call } = part
        return [call]
      }
    }
  })
}

/** An answer's selection toolbar card as text: the AI SDK leaves data parts out of an answer. */
function withCardsAsText(parts: readonly Part[]): Part[] {
  return parts.map((part) =>
    part.type === "data-card" ? { type: "text", text: cardAnswerText(part.data) } : part,
  )
}

/** The line that closes an answer which did not end, before the user's next message. */
function closingNote(message: ChatUIMessage, next: ChatUIMessage | undefined): string | null {
  if (next?.role !== "user") return null
  const status = message.metadata?.turn?.status
  if (status === undefined || status === "done") return null
  return status === "stopped" ? STOPPED_ANSWER_NOTE : UNFINISHED_ANSWER_NOTE
}

/**
 * Left on its tool results, or on nothing, a turn reads as one still running:
 * sent the user's next message after it, GPT-6 Luna went on reading the page
 * in place of answering.
 */
function close(messages: ModelMessage[], note: string): void {
  const last = messages.at(-1)
  if (last?.role === "assistant" && typeof last.content !== "string") {
    messages[messages.length - 1] = {
      ...last,
      content: [...last.content, { type: "text", text: note }],
    }
  } else {
    messages.push({ role: "assistant", content: [{ type: "text", text: note }] })
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** The message with its tool calls as every provider takes them (`sendableToolName`). */
function toSendable(message: ModelMessage): ModelMessage {
  if (
    (message.role !== "assistant" && message.role !== "tool") ||
    typeof message.content === "string"
  ) {
    return message
  }
  return {
    ...message,
    content: message.content.map((part) => {
      if (part.type === "tool-result") return { ...part, toolName: sendableToolName(part.toolName) }
      if (part.type !== "tool-call") return part
      return {
        ...part,
        toolName: sendableToolName(part.toolName),
        // A call whose input could not be read as JSON: providers take an object only.
        input: isObject(part.input) ? part.input : {},
      }
    }),
  } as ModelMessage
}

export interface ProjectionOptions {
  /** `contextFingerprint` of the turn the request is for. */
  fingerprint: string
  /** Whether the model the step is for reads images. Without, every image is left out. */
  imageInput?: boolean
  /** The images the conversation's messages name, by id (`readStepImages`). */
  images?: ReadonlyMap<string, ChatStepImage>
  /**
   * As if a `trimmed` record stood at the end: what the conversation comes to
   * once everything in it that can be left out has been.
   */
  cutAll?: boolean
}

/** The conversation as a model step is sent it, without the system prompt. */
export async function projectContext(
  log: readonly ChatUIMessage[],
  options: ProjectionOptions,
): Promise<ModelMessage[]> {
  const records = readRecords(log)
  const openTurn = Math.max(
    0,
    log.findLastIndex((message) => message.role === "user"),
  )
  const resultsLeftOutBefore = options.cutAll ? openTurn : records.resultsLeftOutBefore
  const stateDroppedBefore = options.cutAll
    ? { message: log.length, part: 0 }
    : records.stateDroppedBefore
  const readers = outputReaders(log)

  /** The image as the user's message at `index` gives it: itself, or why it is left out. */
  const imageOf =
    (index: number) =>
    (data: ChatImageData): UserContentPart => {
      const image = options.images?.get(data.id)
      let leftOut: ChatImageLeftOut | null = null
      if (options.imageInput !== true) leftOut = "model"
      else if (records.imagesLeftOutBefore !== undefined && index < records.imagesLeftOutBefore)
        leftOut = "dropped"
      else if (resultsLeftOutBefore !== undefined && index < resultsLeftOutBefore) leftOut = "room"
      else if (!image) leftOut = "missing"
      return leftOut !== null || !image
        ? { type: "text", text: LEFT_OUT_IMAGE_NOTES[leftOut ?? "missing"] }
        : { type: "file", mediaType: image.mediaType, data: image.data }
    }

  const messages: ModelMessage[] = records.summary ? [summaryMessage(records.summary.text)] : []
  for (let index = records.summary?.from ?? 0; index < log.length; index++) {
    const message = log[index]!
    if (message.role === "user") {
      messages.push(toUserModelMessage(message, imageOf(index)))
      continue
    }
    const written = message.metadata?.fingerprint
    for (const piece of piecesOf(message, index, stateDroppedBefore)) {
      let converted = await convertToModelMessages<ChatUIMessage>(
        [{ role: "assistant", parts: withCardsAsText(withoutDecisions(piece.parts)) }],
        // A call nothing answers has every provider refuse the conversation.
        { tools: readers, ignoreIncompleteToolCalls: true },
      )
      if (isBefore(piece.place, stateDroppedBefore) || written !== options.fingerprint) {
        converted = stripProviderState(converted)
      }
      if (resultsLeftOutBefore !== undefined && index < resultsLeftOutBefore) {
        converted = leaveOutLargeToolResults(converted, KEPT_TOOL_RESULT_MAX_TOKENS)
      }
      messages.push(...converted)
    }
    const note = closingNote(message, log[index + 1])
    if (note !== null) close(messages, note)
  }
  return messages.map(toSendable)
}
