import type { ReasoningUIPart, TextUIPart } from "ai"
import type { ToolCallPart } from "./call-title"
import type { ChatActionVersion } from "@/utils/chat/action-version"
import type {
  ChatCompactionData,
  ChatToolOutput,
  ChatUIMessage,
  ChatWebSource,
} from "@/utils/chat/types"
import type { ErrorAction } from "@/utils/error-action"
import { getToolName, isToolUIPart } from "ai"

// How an answer is laid out: its text, its cards, and the steps the model took
// (thinking, tool calls), one group as long as nothing else is drawn between
// them. Nothing here changes what is kept or what the model reads.

type Part = ChatUIMessage["parts"][number]

/**
 * How a step ended, as its line shows it:
 * - `running`: still going, in an answer being written;
 * - `cut`: no result, in an answer that is over (it was stopped);
 * - `done`: worked;
 * - `empty`: worked, and found nothing to give (`ChatToolOutput.outcome`);
 * - `blocked`: did not, and the user can change that (a button under it);
 * - `failed`: did not;
 * - `denied`: the user did not allow it.
 */
export type StepState = "running" | "cut" | "done" | "empty" | "blocked" | "failed" | "denied"

export type StepRow =
  | { kind: "reasoning"; key: string; part: ReasoningUIPart; state: "running" | "done" }
  | {
      kind: "tool"
      key: string
      /** One call, or calls that read one part after another of the same thing. */
      calls: ToolCallPart[]
      state: StepState
      output: ChatToolOutput | null
    }

export type ToolStepRow = Extract<StepRow, { kind: "tool" }>

export type AnswerSegment =
  /** Steps with nothing else drawn between them. `live`: those the answer is working on. */
  | { kind: "steps"; key: string; rows: StepRow[]; live: boolean }
  | { kind: "text"; key: string; part: TextUIPart }
  /** The calls of a step that wait for the user, answered on one card. */
  | { kind: "approval"; key: string; calls: ToolCallPart[] }
  | { kind: "card"; key: string; part: Extract<Part, { type: "data-card" }> }
  /** The version of an AI action the answer ends up with, for the user to see and save, or one they saved. */
  | { kind: "version"; key: string; version: ChatActionVersion }
  | { kind: "compaction"; key: string; part: Extract<Part, { type: "data-compaction" }> }

function isErrorAction(value: unknown): value is ErrorAction {
  const action = value as Partial<ErrorAction> | null | undefined
  return typeof action?.label === "string" && typeof action.url === "string"
}

/** The pages a tool's answer names that a link may open: web pages only. */
function webSourcesOf(value: unknown): ChatWebSource[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (source): source is ChatWebSource =>
      typeof (source as Partial<ChatWebSource> | null)?.title === "string" &&
      typeof (source as Partial<ChatWebSource> | null)?.url === "string" &&
      /^https?:\/\//i.test((source as ChatWebSource).url),
  )
}

/** What a call answered, as far as the panel reads it: null while it has not. */
export function toolOutput(part: ToolCallPart): ChatToolOutput | null {
  if (part.state === "output-error") return { text: part.errorText, isError: true }
  if (part.state !== "output-available") return null
  const output = part.output as Partial<ChatToolOutput> | null | undefined
  if (typeof output?.text !== "string") return null
  const sources = webSourcesOf(output.sources)
  return {
    text: output.text,
    isError: output.isError === true,
    ...(sources.length > 0 && { sources }),
    ...(isErrorAction(output.action) && { action: output.action }),
    ...(typeof output.siteAccess === "string" && { siteAccess: output.siteAccess }),
    ...(output.outcome === "empty" && { outcome: "empty" as const }),
    ...(output.version && { version: output.version }),
  }
}

/** The versions of AI actions an answer made, in order. */
export function actionVersionsOf(message: ChatUIMessage): ChatActionVersion[] {
  return message.parts.flatMap((part) => (isToolUIPart(part) && toolOutput(part)?.version) || [])
}

/** How a call ended. `live`: whether the answer it is in is still being written. */
export function stepState(part: ToolCallPart, live: boolean): StepState {
  if (part.state === "output-denied") return "denied"
  const output = toolOutput(part)
  if (output === null) return live ? "running" : "cut"
  if (output.outcome === "empty") return "empty"
  if (output.siteAccess || output.action) return "blocked"
  return output.isError ? "failed" : "done"
}

/** Which part of the same thing a call reads, when it reads one by its number. */
function partNumber(part: ToolCallPart): number | null {
  const name = getToolName(part)
  if (name !== "read_page" && name !== "read_transcript") return null
  const input = (part.input ?? {}) as Record<string, unknown>
  if (input.find || input.from || input.to) return null
  // As the tools read it: a part's number written as a string is still that part.
  const asked = input.part ?? 1
  const number = typeof asked === "number" || typeof asked === "string" ? Number(asked) : Number.NaN
  return Number.isInteger(number) ? number : null
}

/** Whether a call that worked reads the part after the one the row's last call read. */
function readsOn(row: StepRow | undefined, part: ToolCallPart, state: StepState): boolean {
  if (row?.kind !== "tool" || row.state !== "done" || state !== "done") return false
  const last = row.calls.at(-1)!
  const lastNumber = partNumber(last)
  return (
    getToolName(last) === getToolName(part) &&
    lastNumber !== null &&
    partNumber(part) === lastNumber + 1
  )
}

/**
 * Whether the panel draws a compaction record: not one that says nothing, nor
 * one that left out only what the panel never showed (`state`).
 */
export function isRecordDrawn(data: ChatCompactionData): boolean {
  return data.state === "running" || (data.kind !== undefined && data.kind !== "state")
}

/**
 * An answer's parts in the order they are drawn. The steps with nothing else
 * drawn between them are one group, also across a record the panel does not
 * draw; calls that read one part after another of the same page or transcript
 * are one row ("parts 1–10"). Every cut of the conversation reads the same, so
 * one that left out results shows only where none showed before it; a
 * summary, which opens to what it says, always shows.
 *
 * Of an AI action the answer tried more than once, the last version is drawn
 * and the others are steps, but for one of `savedVersions`, by its id: the
 * button that undoes it is on its card.
 */
export function answerSegments(
  message: ChatUIMessage,
  live: boolean,
  savedVersions: ReadonlySet<string> = new Set(),
): AnswerSegment[] {
  const segments: AnswerSegment[] = []
  let steps: Extract<AnswerSegment, { kind: "steps" }> | null = null
  let approval: Extract<AnswerSegment, { kind: "approval" }> | null = null
  let cutTold = false
  const lastVersions = new Map(
    actionVersionsOf(message).map((version) => [version.action.id, version.id]),
  )

  const stepsFrom = (key: string) => {
    if (steps) return steps
    steps = { kind: "steps", key, rows: [], live: false }
    segments.push(steps)
    return steps
  }

  message.parts.forEach((part, index) => {
    const key = `${index}`
    if (part.type === "step-start") return
    if (part.type === "reasoning") {
      const running = live && part.state === "streaming"
      stepsFrom(key).rows.push({
        kind: "reasoning",
        key,
        part,
        state: running ? "running" : "done",
      })
      return
    }
    if (isToolUIPart(part)) {
      if (part.state === "approval-requested") {
        if (!approval) {
          approval = { kind: "approval", key, calls: [] }
          segments.push(approval)
        }
        approval.calls.push(part)
        steps = null
        return
      }
      const group = stepsFrom(key)
      const state = stepState(part, live)
      const output = toolOutput(part)
      const last = group.rows.at(-1)
      if (readsOn(last, part, state)) {
        ;(last as ToolStepRow).calls.push(part)
      } else {
        group.rows.push({ kind: "tool", key: part.toolCallId, calls: [part], state, output })
      }
      const version = output?.version
      if (
        version &&
        (lastVersions.get(version.action.id) === version.id || savedVersions.has(version.id))
      ) {
        steps = null
        segments.push({ kind: "version", key: `${key}-version`, version })
      }
      return
    }
    if (part.type === "text") {
      if (!part.text.trim()) return
      steps = null
      segments.push({ kind: "text", key, part })
      return
    }
    if (part.type === "data-card") {
      steps = null
      segments.push({ kind: "card", key, part })
      return
    }
    if (part.type === "data-compaction") {
      const { data } = part
      if (!isRecordDrawn(data)) return
      if (data.kind === "trimmed" || data.kind === "summary") {
        if (data.kind === "trimmed" && cutTold) return
        cutTold = true
      }
      steps = null
      segments.push({ kind: "compaction", key, part })
    }
  })

  // The steps an answer being written ends with are the ones it is working on.
  const last = segments.at(-1)
  if (live && last?.kind === "steps") last.live = true
  return segments
}

/**
 * Whether to say the user stopped the answer. A new message sent while its
 * calls waited for the user says no to each and ends it as stopped too: an
 * answer that ends on calls the user declined does not say so.
 */
export function stoppedByUser(message: ChatUIMessage): boolean {
  if (message.metadata?.turn?.status !== "stopped") return false
  // Back over the calls the answer ends with.
  for (let index = message.parts.length - 1; index >= 0; index--) {
    const part = message.parts[index]!
    if (!isToolUIPart(part)) return true
    if (part.state === "output-denied") return false
  }
  return true
}

/** The pages a group's searches found. */
export function sourcesOf(rows: readonly StepRow[]): ChatWebSource[] {
  return rows.flatMap((row) => (row.kind === "tool" ? (row.output?.sources ?? []) : []))
}

/** How many steps a group took: each call, and each time the model thought. */
export function stepCount(rows: readonly StepRow[]): number {
  return rows.reduce((sum, row) => sum + (row.kind === "tool" ? row.calls.length : 1), 0)
}

export function rowsIn(rows: readonly StepRow[], state: StepState): ToolStepRow[] {
  return rows.filter((row): row is ToolStepRow => row.kind === "tool" && row.state === state)
}
