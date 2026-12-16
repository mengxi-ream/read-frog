import type { StepRow } from "../answer-steps"
import type { ChatUIMessage } from "@/utils/chat/types"
import { describe, expect, it } from "vitest"
import { answerSegments, rowsIn, sourcesOf, stepCount, stepState } from "../answer-steps"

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
