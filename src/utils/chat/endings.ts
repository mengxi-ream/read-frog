import type { FinishReason } from "ai"
import type { ChatUIMessage } from "./types"
import { isToolUIPart } from "ai"

/**
 * How a step can end, and what is kept of it. A step is one model call and
 * the tools it ran, and the AI SDK runs tools only once the model has said
 * all of its part (`isToolExecutionAllowedFinishReason`): a step whose model
 * call did not end whole has run none.
 *
 * | The step ended                               | Kept of it                                | The turn       |
 * | -------------------------------------------- | ----------------------------------------- | -------------- |
 * | whole, with no tool call                     | all of it                                 | is done        |
 * | whole, every tool call answered              | all of it                                 | goes on        |
 * | whole, some calls waiting for the user       | all of it                                 | waits for them |
 * | on the output limit, a filter, calls not run | the text that was shown                   | fails, cut off |
 * | on an error, or with no end, no tool run     | nothing: trying again sends the step anew | fails          |
 * | on an error, or with no end, its tools run   | all of it, each unanswered call marked so | fails          |
 * | stopped while the model wrote                | the text that was shown                   | is stopped     |
 * | stopped while its tools ran                  | all of it, each unanswered call marked so | is stopped     |
 *
 * What a tool did stands whatever came after it: the model has to read that
 * a call was made before it makes the call again. Text that is kept of a step
 * that did not end whole is kept bare: a thinking block cut short has no
 * signature, and an item of a response that never finished is not one the
 * provider takes back by its id. No step is kept as text alone with the turn
 * left to go on, which would end the conversation a provider is sent on the
 * model's own words: Claude refuses that while it thinks.
 */

type Part = ChatUIMessage["parts"][number]

/**
 * What a finish reason says of the model's own part of a step. A reason added
 * to the AI SDK's is missing here until it is given a row, and does not compile.
 */
export const MODEL_ENDED = {
  stop: "whole",
  "tool-calls": "whole",
  // Some gateways end a whole answer on it.
  other: "whole",
  length: "cut",
  "content-filter": "cut",
  error: "broken",
  // The provider's stream ended before it had said it was done.
  interrupted: "broken",
} as const satisfies Record<FinishReason, "whole" | "cut" | "broken">

const callNote = (why: string) =>
  `${why} before this call finished. If it changes anything, it may or may not have taken effect: check before making it again.`
export const STOPPED_CALL_NOTE = callNote("The user stopped the answer")
export const INTERRUPTED_CALL_NOTE = callNote("The browser stopped Read Frog")
const BROKEN_OFF_CALL_NOTE = callNote("The answer broke off")
/**
 * What the model reads of a call the user did not allow, whether they said no
 * on its card or wrote a new message in place of answering it.
 */
export const DECLINED_CALL_NOTE =
  "The user did not allow this call, so it did not run and nothing was changed. Do not make it again unless the user asks for it."
const notRunNote = (why: string) =>
  `The user allowed this call, but ${why} before it ran, so nothing was changed.`
/** What the model reads of a call the user allowed, where the turn failed before it ran it. */
export const NOT_RUN_CALL_NOTE = notRunNote("the answer failed")
/** What the model reads of a call the user allowed, where they stopped the turn before it ran it. */
export const STOPPED_NOT_RUN_CALL_NOTE = notRunNote("they stopped the answer")

/** One step as it ran. */
export interface StepRun {
  /** The step's parts, as the panel was sent them. */
  parts: readonly Part[]
  /**
   * How the model ended its own part of the step; none when it did not get
   * that far. On `stop` and `tool-calls` the AI SDK then runs the step's tools.
   */
  modelFinish: FinishReason | undefined
  /** The first error the step met, if any. */
  error: unknown
  /** Whether the user stopped the turn while the step ran. */
  aborted: boolean
}

export type StepEnding =
  /**
   * Kept whole. `tools`: the model called tools and waits for the next step.
   * `waiting`: calls of the step wait for the user before the next one.
   */
  | { end: "done" | "tools" | "waiting"; parts: Part[] }
  /** Kept as `parts`, and the turn ends on it. `failed`: it broke off once its tools ran. */
  | { end: "stopped" | "cut_off" | "failed"; parts: Part[] }
  | { end: "broke_off" }

/** Whether the part is a tool call that has its answer: a result, or the user's no. */
export function isAnsweredCall(part: Part): boolean {
  return (
    isToolUIPart(part) &&
    (part.state === "output-available" ||
      part.state === "output-error" ||
      part.state === "output-denied")
  )
}

/** Whether the part is a tool call that waits for the user to allow it. */
export function isWaitingCall(part: Part): boolean {
  return isToolUIPart(part) && part.state === "approval-requested"
}

/**
 * The part as the user's decision leaves it, for a call that waited for
 * them: one allowed is to run, one not allowed has the model told so.
 */
export function decideCall(part: Part, approved: boolean): Part {
  if (!isToolUIPart(part) || part.state !== "approval-requested") return part
  const { id, descriptor } = part.approval
  return approved
    ? { ...part, state: "approval-responded", approval: { id, approved, descriptor } }
    : {
        ...part,
        state: "output-denied",
        approval: { id, approved, reason: DECLINED_CALL_NOTE, descriptor },
      }
}

/** The step's text as it was shown, with nothing a provider attached to it. */
function shownText(parts: readonly Part[]): Part[] {
  const texts = parts.flatMap((part): Part[] =>
    part.type === "text" && part.text.trim()
      ? [{ type: "text", text: part.text, state: "done" }]
      : [],
  )
  return texts.length > 0 ? [{ type: "step-start" }, ...texts] : []
}

/**
 * The parts with a result for each call that has none, which says the call
 * was not seen to finish: every call needs a result, and the model is to
 * check before it makes a call again that may have gone through. That is a
 * call allowed to run as well. A call whose input was still being written,
 * or that still waited for the user, never ran, and goes.
 */
export function answerOpenCalls(parts: readonly Part[], note: string): Part[] {
  return parts.flatMap((part): Part[] => {
    if (!isToolUIPart(part) || isAnsweredCall(part)) return [part]
    if (part.state !== "input-available" && part.state !== "approval-responded") return []
    const { toolCallId, input, callProviderMetadata } = part
    const answered = {
      toolCallId,
      ...(part.title !== undefined && { title: part.title }),
      state: "output-error" as const,
      input,
      errorText: note,
      ...(callProviderMetadata && { callProviderMetadata }),
    }
    return [
      // A call to a name the model made up is kept under that name when its
      // provider streamed the call's input: the AI SDK had no tool to go by.
      part.type === "dynamic-tool"
        ? { type: part.type, toolName: part.toolName, ...answered }
        : { type: part.type, ...answered },
    ]
  })
}

/**
 * The parts with a result for each call the user allowed that has not run,
 * for a turn that fails or is stopped: the turn runs them one at a time, each
 * answered as it ends, so one still to run never began, and `note` says so.
 * Unanswered, it would be left out of what the model is sent, and on screen
 * read as a call that ran.
 */
export function answerAllowedCalls(parts: readonly Part[], note: string): Part[] {
  return parts.flatMap((part) =>
    isToolUIPart(part) && part.state === "approval-responded"
      ? answerOpenCalls([part], note)
      : [part],
  )
}

/** What is kept of a step, and how its turn goes on, by how the step ended. */
export function settleStep(run: StepRun): StepEnding {
  const calls = run.parts.filter(isToolUIPart)
  const model = run.modelFinish === undefined ? "broken" : MODEL_ENDED[run.modelFinish]
  const toolsRan =
    calls.length > 0 && (run.modelFinish === "stop" || run.modelFinish === "tool-calls")

  if (toolsRan) {
    const waits =
      !run.aborted &&
      run.error === undefined &&
      calls.some(isWaitingCall) &&
      calls.every((call) => isAnsweredCall(call) || isWaitingCall(call))
    if (waits) return { end: "waiting", parts: [...run.parts] }
    const parts = answerOpenCalls(run.parts, run.aborted ? STOPPED_CALL_NOTE : BROKEN_OFF_CALL_NOTE)
    if (run.aborted) return { end: "stopped", parts }
    const whole = run.error === undefined && calls.every(isAnsweredCall)
    return { end: whole ? "tools" : "failed", parts }
  }
  if (run.aborted) {
    // An answer that was already whole is not stopped by a stop that came after it.
    return model === "whole" && calls.length === 0
      ? { end: "done", parts: [...run.parts] }
      : { end: "stopped", parts: shownText(run.parts) }
  }
  if (model === "broken" || run.error !== undefined) return { end: "broke_off" }
  // Calls the AI SDK did not run: the step ended on a reason it runs none for.
  if (model === "cut" || calls.length > 0) return { end: "cut_off", parts: shownText(run.parts) }
  return { end: "done", parts: [...run.parts] }
}

/**
 * A cut-off answer's parts without the text its cut-off step showed, for
 * writing that step anew. A step cut off before it showed any left nothing
 * (`shownText`): the answer then ends on a step that ran its tools, which
 * stays with whatever was written after it.
 */
export function withoutCutOffText(parts: readonly Part[]): Part[] {
  const start = parts.findLastIndex((part) => part.type === "step-start")
  if (start === -1) return [...parts]
  const isShownText = parts.slice(start + 1).every((part) => part.type === "text")
  return isShownText ? parts.slice(0, start) : [...parts]
}
