import type { StepRun } from "../endings"
import type { ChatUIMessage } from "../types"
import { describe, expect, it } from "vitest"
import {
  answerAllowedCalls,
  answerOpenCalls,
  DECLINED_CALL_NOTE,
  decideCall,
  INTERRUPTED_CALL_NOTE,
  NOT_RUN_CALL_NOTE,
  settleStep,
  STOPPED_CALL_NOTE,
  withoutCutOffText,
} from "../endings"

type Part = ChatUIMessage["parts"][number]

const SIGNATURE = { anthropic: { signature: "sig" } }

const START: Part = { type: "step-start" }
const THINKING: Part = {
  type: "reasoning",
  text: "I should read the page.",
  state: "done",
  providerMetadata: SIGNATURE,
}
const text = (value: string): Part => ({
  type: "text",
  text: value,
  state: "done",
  providerMetadata: { openai: { itemId: "msg_1" } },
})
const answered = (id: string): Part => ({
  type: "dynamic-tool",
  toolCallId: id,
  toolName: "read_page",
  state: "output-available",
  input: {},
  output: { text: "Frogs." },
})
const running = (id: string): Part => ({
  type: "dynamic-tool",
  toolCallId: id,
  toolName: "create_notes",
  title: "Save notes",
  state: "input-available",
  input: { notes: [] },
  callProviderMetadata: SIGNATURE,
})
const beingWritten = (id: string): Part => ({
  type: "dynamic-tool",
  toolCallId: id,
  toolName: "read_page",
  state: "input-streaming",
  input: undefined,
})

const waiting = (id: string): Part => ({
  type: "dynamic-tool",
  toolCallId: id,
  toolName: "delete_notes",
  state: "approval-requested",
  input: { ids: ["n1"] },
  approval: { id: `approval_${id}`, descriptor: { notebase: "Words" } },
})

const step = (run: Partial<StepRun> & Pick<StepRun, "parts">): StepRun => ({
  modelFinish: "stop",
  error: undefined,
  aborted: false,
  ...run,
})

describe("settleStep", () => {
  it("keeps a step that ended whole with no tool call, and the turn is done", () => {
    const parts = [START, THINKING, text("It is about frogs.")]
    expect(settleStep(step({ parts }))).toEqual({ end: "done", parts })
  })

  it("keeps a step whose every call was answered, and the turn goes on", () => {
    const parts = [START, THINKING, answered("call_1"), answered("call_2")]
    expect(settleStep(step({ parts, modelFinish: "tool-calls" }))).toEqual({ end: "tools", parts })
  })

  // Some gateways end a whole answer on it.
  it("takes a step that ended on a reason of the provider's own for a whole one", () => {
    const parts = [START, text("It is about frogs.")]
    expect(settleStep(step({ parts, modelFinish: "other" }))).toEqual({ end: "done", parts })
  })

  it.each(["length", "content-filter"] as const)(
    "keeps the text of a step that ended on %s, bare, and none of its calls",
    (modelFinish) => {
      const parts = [START, THINKING, text("Frogs are"), running("call_1")]
      expect(settleStep(step({ parts, modelFinish }))).toEqual({
        end: "cut_off",
        parts: [START, { type: "text", text: "Frogs are", state: "done" }],
      })
    },
  )

  it("keeps nothing of a cut-off step that had shown no text", () => {
    const parts = [START, THINKING, running("call_1")]
    expect(settleStep(step({ parts, modelFinish: "length" }))).toEqual({
      end: "cut_off",
      parts: [],
    })
  })

  // The AI SDK runs tools on `stop` and `tool-calls` only.
  it("takes a step for cut off when it ended with calls that were not run", () => {
    const parts = [START, text("Let me read."), running("call_1")]
    expect(settleStep(step({ parts, modelFinish: "other" }))).toEqual({
      end: "cut_off",
      parts: [START, { type: "text", text: "Let me read.", state: "done" }],
    })
  })

  it.each(["error", "interrupted", undefined] as const)(
    "keeps nothing of a step whose model broke off (finish: %s)",
    (modelFinish) => {
      const parts = [START, THINKING, text("Frogs are")]
      expect(settleStep(step({ parts, modelFinish }))).toEqual({ end: "broke_off" })
    },
  )

  // Kept, the answer would stand at the end of what the next try is sent:
  // a conversation that ends on the model's own words.
  it("keeps nothing of a step that met an error and ran no tool, whole as its model left it", () => {
    const parts = [START, THINKING, text("It is about frogs.")]
    const run = step({ parts, error: new Error("Overloaded") })
    expect(settleStep(run)).toEqual({ end: "broke_off" })
  })

  it("keeps nothing of a step that met an error with calls that were not run", () => {
    const parts = [START, text("Let me read."), running("call_1")]
    const run = step({ parts, modelFinish: "other", error: new Error("Overloaded") })
    expect(settleStep(run)).toEqual({ end: "broke_off" })
  })

  describe("once its tools ran", () => {
    it("keeps all of a step that met an error, and the turn fails after it", () => {
      const parts = [START, THINKING, answered("call_1")]
      const run = step({ parts, modelFinish: "tool-calls", error: new Error("A warning") })
      expect(settleStep(run)).toEqual({ end: "failed", parts })
    })

    it("keeps all of a step that ended before every call was answered, and marks those", () => {
      const parts = [START, answered("call_1"), running("call_2")]
      const ending = settleStep(step({ parts, modelFinish: "tool-calls" }))
      expect(ending).toMatchObject({ end: "failed", parts: [START, answered("call_1"), {}] })
      expect("parts" in ending && ending.parts[2]).toMatchObject({
        toolCallId: "call_2",
        state: "output-error",
        errorText: expect.stringMatching(/^The answer broke off before this call finished/),
      })
    })
  })

  describe("when the user stopped the turn", () => {
    it("keeps the text shown of a step whose model was still writing, and no call of it", () => {
      const parts = [START, THINKING, text("Frogs are"), running("call_1"), beingWritten("call_2")]
      const run = step({ parts, modelFinish: undefined, aborted: true })
      expect(settleStep(run)).toEqual({
        end: "stopped",
        parts: [START, { type: "text", text: "Frogs are", state: "done" }],
      })
    })

    it("keeps nothing of a step that had shown no text yet", () => {
      const run = step({ parts: [START, THINKING], modelFinish: undefined, aborted: true })
      expect(settleStep(run)).toEqual({ end: "stopped", parts: [] })
    })

    it("keeps all of a step whose tools were running, and marks each call left unanswered", () => {
      const parts = [START, THINKING, answered("call_1"), running("call_2")]
      const run = step({ parts, modelFinish: "tool-calls", aborted: true })
      expect(settleStep(run)).toEqual({
        end: "stopped",
        parts: [
          START,
          THINKING,
          answered("call_1"),
          {
            type: "dynamic-tool",
            toolCallId: "call_2",
            toolName: "create_notes",
            title: "Save notes",
            state: "output-error",
            input: { notes: [] },
            errorText: STOPPED_CALL_NOTE,
            callProviderMetadata: SIGNATURE,
          },
        ],
      })
    })

    // The stop cut the request short, which the step met as an error.
    it("takes the step for stopped, whatever error the stop left it with", () => {
      const parts = [START, text("Frogs are")]
      const run = step({
        parts,
        modelFinish: undefined,
        aborted: true,
        error: new Error("Aborted"),
      })
      expect(settleStep(run)).toMatchObject({ end: "stopped" })
    })

    it("does not take for stopped an answer that was already whole", () => {
      const parts = [START, text("It is about frogs.")]
      expect(settleStep(step({ parts, aborted: true }))).toEqual({ end: "done", parts })
    })

    it("keeps the text of an answer that was cut off as it was stopped", () => {
      const parts = [START, THINKING, text("Frogs are")]
      expect(settleStep(step({ parts, modelFinish: "length", aborted: true }))).toEqual({
        end: "stopped",
        parts: [START, { type: "text", text: "Frogs are", state: "done" }],
      })
    })
  })
})

describe("a call to a name the model made up, kept by that name", () => {
  const madeUp = (state: "input-available" | "output-error"): Part =>
    state === "output-error"
      ? {
          type: "tool-functions.read",
          toolCallId: "call_1",
          state,
          input: {},
          errorText: "No such tool.",
        }
      : { type: "tool-functions.read", toolCallId: "call_1", state, input: {} }

  it("is a call like any other: answered, the turn goes on", () => {
    const parts = [START, madeUp("output-error")]
    expect(settleStep(step({ parts, modelFinish: "tool-calls" }))).toEqual({ end: "tools", parts })
  })

  it("is answered as it is when it was left open", () => {
    expect(answerOpenCalls([madeUp("input-available")], STOPPED_CALL_NOTE)).toEqual([
      {
        type: "tool-functions.read",
        toolCallId: "call_1",
        state: "output-error",
        input: {},
        errorText: STOPPED_CALL_NOTE,
      },
    ])
  })
})

describe("a step whose calls wait for the user", () => {
  it("is kept whole, its other calls answered, and the turn waits", () => {
    const parts = [START, answered("call_1"), waiting("call_2")]
    expect(settleStep(step({ parts, modelFinish: "tool-calls" }))).toEqual({
      end: "waiting",
      parts,
    })
  })

  it("is stopped like any other when the user stops it, and nothing waits", () => {
    const ending = settleStep(
      step({ parts: [START, waiting("call_1")], modelFinish: "tool-calls", aborted: true }),
    )
    expect(ending).toEqual({ end: "stopped", parts: [START] })
  })

  it("is not kept to wait when a call of it is still running", () => {
    const ending = settleStep(
      step({
        parts: [START, running("call_1"), waiting("call_2")],
        modelFinish: "tool-calls",
        error: new Error("The stream broke"),
      }),
    )
    expect(ending.end).toBe("failed")
  })
})

describe("decideCall", () => {
  it("leaves an allowed call to run, keeping what its card showed", () => {
    expect(decideCall(waiting("call_1"), true)).toMatchObject({
      state: "approval-responded",
      approval: { id: "approval_call_1", approved: true, descriptor: { notebase: "Words" } },
    })
  })

  it("answers a call the user did not allow with what the model is to read", () => {
    expect(decideCall(waiting("call_1"), false)).toMatchObject({
      state: "output-denied",
      approval: { id: "approval_call_1", approved: false, reason: DECLINED_CALL_NOTE },
    })
  })

  it("leaves a call that does not wait as it is", () => {
    expect(decideCall(answered("call_1"), false)).toEqual(answered("call_1"))
  })
})

describe("answerOpenCalls", () => {
  it("answers a call the user allowed that had not run, and drops one that still waits", () => {
    const allowed = decideCall(waiting("call_1"), true)
    const parts = answerOpenCalls([START, allowed, waiting("call_2")], INTERRUPTED_CALL_NOTE)
    expect(parts).toEqual([
      START,
      expect.objectContaining({ toolCallId: "call_1", state: "output-error" }),
    ])
  })

  it("answers each call that was running, and drops one whose input was still being written", () => {
    const parts = answerOpenCalls(
      [START, answered("call_1"), running("call_2"), beingWritten("call_3")],
      INTERRUPTED_CALL_NOTE,
    )
    expect(parts).toHaveLength(3)
    expect(parts[1]).toEqual(answered("call_1"))
    expect(parts[2]).toMatchObject({
      toolCallId: "call_2",
      state: "output-error",
      errorText: INTERRUPTED_CALL_NOTE,
    })
  })
})

describe("answerAllowedCalls", () => {
  it("answers each call the user allowed that has not run, and leaves every other part as it is", () => {
    const allowed = decideCall(waiting("call_2"), true)
    const declined = decideCall(waiting("call_3"), false)
    const parts = answerAllowedCalls(
      [START, answered("call_1"), allowed, declined],
      NOT_RUN_CALL_NOTE,
    )
    expect(parts).toEqual([
      START,
      answered("call_1"),
      expect.objectContaining({
        toolCallId: "call_2",
        state: "output-error",
        errorText: NOT_RUN_CALL_NOTE,
      }),
      declined,
    ])
  })
})

describe("withoutCutOffText", () => {
  const RECORD: Part = {
    type: "data-compaction",
    id: "compaction-0",
    data: { state: "done", kind: "trimmed" },
  }

  it("drops the text the cut-off step showed and keeps the steps before it", () => {
    const first = [START, answered("call_1")]
    expect(withoutCutOffText([...first, START, text("Frogs are")])).toEqual(first)
  })

  it("leaves nothing of an answer that was one step", () => {
    expect(withoutCutOffText([START, text("Frogs are")])).toEqual([])
  })

  it("keeps a step that ran its tools when the step cut off after it showed nothing", () => {
    const kept = [START, THINKING, answered("call_1")]
    expect(withoutCutOffText(kept)).toEqual(kept)
    expect(withoutCutOffText([START, answered("call_1"), ...kept])).toEqual([
      START,
      answered("call_1"),
      ...kept,
    ])
  })

  it("keeps a step that wrote before it called its tools", () => {
    const kept = [START, text("Let me read it."), answered("call_1")]
    expect(withoutCutOffText(kept)).toEqual(kept)
  })

  it("keeps a record written after the last step that ran its tools", () => {
    const kept = [START, answered("call_1"), RECORD]
    expect(withoutCutOffText(kept)).toEqual(kept)
    expect(withoutCutOffText([...kept, START, text("Frogs are")])).toEqual(kept)
  })

  it("keeps the records of an answer whose only step showed nothing", () => {
    expect(withoutCutOffText([RECORD])).toEqual([RECORD])
  })
})
