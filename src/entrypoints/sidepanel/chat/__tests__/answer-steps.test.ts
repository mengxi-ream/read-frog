import type { StepRow } from "../answer-steps"
import type { ChatCompactionData, ChatUIMessage } from "@/utils/chat/types"
import { describe, expect, it } from "vitest"
import {
  actionVersionsOf,
  answerSegments,
  rowsIn,
  sourcesOf,
  stepCount,
  stepState,
  stoppedByUser,
} from "../answer-steps"

type Part = ChatUIMessage["parts"][number]

const done = (toolCallId: string, toolName: string, input: unknown, output: unknown): Part => ({
  type: "dynamic-tool",
  toolName,
  toolCallId,
  state: "output-available",
  input,
  output,
})

const asked = (toolCallId: string, toolName: string, input: unknown): Part => ({
  type: "dynamic-tool",
  toolName,
  toolCallId,
  state: "input-available",
  input,
})

const text = (value: string): Part => ({ type: "text", text: value, state: "done" })

const answerOf = (...parts: Part[]): ChatUIMessage => ({ id: "a1", role: "assistant", parts })

const record = (id: string, data: ChatCompactionData): Part => ({
  type: "data-compaction",
  id,
  data,
})

/** What each segment is, and for steps what each row is. */
function shape(message: ChatUIMessage, live = false) {
  return answerSegments(message, live).map((segment) =>
    segment.kind === "steps"
      ? {
          steps: segment.rows.map((row: StepRow) =>
            row.kind === "reasoning" ? "reasoning" : `${row.calls.length}×${row.state}`,
          ),
          live: segment.live,
        }
      : segment.kind,
  )
}

describe("answerSegments", () => {
  it("groups the steps between two stretches of text, and leaves out an empty text", () => {
    const message = answerOf(
      { type: "step-start" },
      { type: "reasoning", text: "Looking.", state: "done" },
      done("c1", "read_page", {}, { text: "Page." }),
      text(" "),
      done("c2", "web_search", { queries: ["frog"] }, { text: "Results." }),
      text("First."),
      done("c3", "read_url", { url: "https://example.com" }, { text: "Page." }),
      text("Second."),
    )
    expect(shape(message)).toEqual([
      { steps: ["reasoning", "1×done", "1×done"], live: false },
      "text",
      { steps: ["1×done"], live: false },
      "text",
    ])
  })

  it("makes the steps an answer being written ends with the ones it is working on", () => {
    const message = answerOf(
      done("c1", "read_page", {}, { text: "Page." }),
      text("So far."),
      asked("c2", "web_search", { queries: ["frog"] }),
    )
    expect(shape(message, true)).toEqual([
      { steps: ["1×done"], live: false },
      "text",
      { steps: ["1×running"], live: true },
    ])
    // Over, the call that never got its result was cut short.
    expect(shape(message)).toEqual([
      { steps: ["1×done"], live: false },
      "text",
      { steps: ["1×cut"], live: false },
    ])
  })

  it("makes one row of calls that read one part after another of the same page", () => {
    const message = answerOf(
      done("c1", "read_page", {}, { text: "1" }),
      done("c2", "read_page", { part: 2 }, { text: "2" }),
      done("c3", "read_page", { part: 3 }, { text: "3" }),
      // A search, another tool and a part that is not the next start rows of their own.
      done("c4", "read_page", { find: "frog" }, { text: "Found." }),
      done("c5", "read_transcript", { part: 2 }, { text: "2" }),
      done("c6", "read_transcript", { part: 4 }, { text: "4" }),
      done("c7", "read_transcript", { part: 5 }, { text: "5" }),
    )
    expect(shape(message)).toEqual([
      { steps: ["3×done", "1×done", "1×done", "2×done"], live: false },
    ])
  })

  it("reads a part's number written as a string as the tools do", () => {
    const message = answerOf(
      done("c1", "read_page", { part: "3" }, { text: "3" }),
      done("c2", "read_page", { part: 2 }, { text: "2" }),
      done("c3", "read_page", { part: "2" }, { text: "2" }),
      done("c4", "read_page", { part: 3 }, { text: "3" }),
      done("c5", "read_page", { part: "four" }, { text: "There is no part." }),
    )
    expect(shape(message)).toEqual([
      { steps: ["1×done", "1×done", "2×done", "1×done"], live: false },
    ])
  })

  it("shows the last version an answer made of each AI action, and leaves those before it to the steps", () => {
    const made = (toolCallId: string, actionId: string) =>
      done(
        toolCallId,
        "draft_action",
        {},
        {
          text: "A version was made.",
          version: { id: `${toolCallId}-version`, action: { id: actionId } },
        },
      )
    const message = answerOf(
      made("c1", "explain"),
      made("c2", "dictionary"),
      made("c3", "explain"),
      text("Both are shorter now."),
    )
    expect(shape(message)).toEqual([
      { steps: ["1×done", "1×done"], live: false },
      "version",
      { steps: ["1×done"], live: false },
      "version",
      "text",
    ])
    const shown = (saved?: ReadonlySet<string>) =>
      answerSegments(message, false, saved).flatMap((segment) =>
        segment.kind === "version" ? segment.version.id : [],
      )
    expect(shown()).toEqual(["c2-version", "c3-version"])
    // Saved while the answer went on: its Undo is nowhere else.
    expect(shown(new Set(["c1-version"]))).toEqual(["c1-version", "c2-version", "c3-version"])
    expect(actionVersionsOf(message)).toHaveLength(3)
  })

  it("puts the calls of a step that wait for the user on one card", () => {
    const waiting = (id: string): Part => ({
      type: "dynamic-tool",
      toolName: "delete_notes",
      toolCallId: id,
      state: "approval-requested",
      input: {},
      approval: { id: `ap-${id}` },
    })
    const segments = answerSegments(
      answerOf(done("c1", "search_notes", {}, { text: "Found." }), waiting("c2"), waiting("c3")),
      false,
    )
    expect(segments.map((segment) => segment.kind)).toEqual(["steps", "approval"])
    expect(segments[1]).toMatchObject({ calls: [{ toolCallId: "c2" }, { toolCallId: "c3" }] })
  })

  it("tells of a cut once, however often it came, and keeps the other lines", () => {
    const cut = (id: string): Part => ({
      type: "data-compaction",
      id,
      data: { state: "done", kind: "trimmed" },
    })
    const message = answerOf(
      cut("c0"),
      text("First."),
      cut("c1"),
      { type: "data-compaction", id: "c2", data: { state: "done", kind: "images" } },
      text("Second."),
    )
    expect(shape(message)).toEqual(["compaction", "text", "compaction", "text"])
  })

  // The background writes such a record between two steps, when the context nears full.
  it("keeps one group of steps across a record it does not draw", () => {
    const message = answerOf(
      { type: "step-start" },
      done("c1", "read_page", {}, { text: "Page." }),
      record("r1", { state: "done", kind: "state" }),
      { type: "step-start" },
      done("c2", "web_search", { queries: ["frog"] }, { text: "Results." }),
      record("r2", { state: "done" }),
      { type: "step-start" },
      done("c3", "read_url", { url: "https://example.com" }, { text: "Page." }),
      text("Answer."),
    )
    expect(shape(message)).toEqual([{ steps: ["1×done", "1×done", "1×done"], live: false }, "text"])
  })

  it("tells of no cut after a summary, and shows every summary", () => {
    const summary = record("s1", { state: "done", kind: "summary", summary: "Frogs so far." })
    const cut = record("t1", { state: "done", kind: "trimmed" })
    expect(shape(answerOf(summary, text("First."), cut, text("Second.")))).toEqual([
      "compaction",
      "text",
      "text",
    ])
    expect(shape(answerOf(cut, text("First."), summary, text("Second.")))).toEqual([
      "compaction",
      "text",
      "compaction",
      "text",
    ])
  })
})

describe("stoppedByUser", () => {
  const stopped = (...parts: Part[]): ChatUIMessage => ({
    ...answerOf(...parts),
    metadata: { turn: { status: "stopped" } },
  })
  const declined = (id: string): Part => ({
    type: "dynamic-tool",
    toolName: "delete_notes",
    toolCallId: id,
    state: "output-denied",
    input: {},
    approval: { id: `ap-${id}`, approved: false },
  })

  it("says the user stopped an answer they stopped", () => {
    expect(stoppedByUser(stopped({ type: "step-start" }, text("The goliath frog is")))).toBe(true)
    expect(
      stoppedByUser(
        stopped(done("c1", "read_page", {}, { text: "Page." }), asked("c2", "read_url", {})),
      ),
    ).toBe(true)
  })

  it("does not for one whose waiting calls a new message declined", () => {
    const message = stopped(
      { type: "step-start" },
      text("I will delete them."),
      declined("c1"),
      asked("c2", "search_notes", {}),
    )
    expect(stoppedByUser(message)).toBe(false)
  })

  it("does for one that went on after a call the user declined", () => {
    const message = stopped(declined("c1"), { type: "step-start" }, text("Then I will keep"))
    expect(stoppedByUser(message)).toBe(true)
  })

  it("does not for an answer that ended otherwise", () => {
    expect(stoppedByUser(answerOf(text("Done.")))).toBe(false)
  })
})

describe("stepState", () => {
  const state = (part: Part, live = false) =>
    stepState(part as Parameters<typeof stepState>[0], live)

  it("tells a call that found nothing from one that failed", () => {
    expect(state(done("c1", "web_search", {}, { text: "No results.", outcome: "empty" }))).toBe(
      "empty",
    )
    expect(state(done("c1", "read_page", {}, { text: "No page.", isError: true }))).toBe("failed")
    expect(state(done("c1", "read_page", {}, { text: "Page." }))).toBe("done")
  })

  it("tells a call the user can do something about", () => {
    expect(
      state(
        done(
          "c1",
          "read_url",
          {},
          { text: "Not allowed.", isError: true, siteAccess: "https://a/*" },
        ),
      ),
    ).toBe("blocked")
    expect(
      state(
        done(
          "c1",
          "web_search",
          {},
          {
            text: "Needs Pro.",
            isError: true,
            action: { label: "Upgrade", url: "https://readfrog.app/pricing" },
          },
        ),
      ),
    ).toBe("blocked")
  })

  it("tells a call the user did not allow, and one that threw", () => {
    expect(
      state({
        type: "dynamic-tool",
        toolName: "delete_notes",
        toolCallId: "c1",
        state: "output-denied",
        input: {},
        approval: { id: "ap", approved: false },
      }),
    ).toBe("denied")
    expect(
      state({
        type: "dynamic-tool",
        toolName: "read_page",
        toolCallId: "c1",
        state: "output-error",
        input: {},
        errorText: "Boom.",
      }),
    ).toBe("failed")
  })
})

describe("what a group of steps adds up to", () => {
  const [group] = answerSegments(
    answerOf(
      { type: "reasoning", text: "Looking.", state: "done" },
      done("c1", "read_page", {}, { text: "1" }),
      done("c2", "read_page", { part: 2 }, { text: "2" }),
      done(
        "c3",
        "web_search",
        { queries: ["frog"] },
        {
          text: "Results.",
          sources: [
            { title: "Frog", url: "https://example.com/frog" },
            { title: "Not a page", url: "javascript:alert(1)" },
          ],
        },
      ),
      done("c4", "create_notes", {}, { text: "Refused.", isError: true }),
    ),
    false,
  )
  const rows = group?.kind === "steps" ? group.rows : []

  it("counts each call and each time the model thought, the merged ones too", () => {
    expect(rows).toHaveLength(4)
    expect(stepCount(rows)).toBe(5)
  })

  it("lists the web pages its searches found", () => {
    expect(sourcesOf(rows)).toEqual([{ title: "Frog", url: "https://example.com/frog" }])
  })

  it("picks out the rows that ended one way", () => {
    expect(rowsIn(rows, "failed").map((row) => row.key)).toEqual(["c4"])
    expect(rowsIn(rows, "blocked")).toEqual([])
  })
})
