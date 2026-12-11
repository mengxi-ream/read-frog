import type { ChatUIMessage } from "../types"
import { describe, expect, it } from "vitest"
import {
  buildSummaryRequest,
  COMPACT_AT,
  COMPACT_TO,
  keptFromCandidates,
  STEP_FITS_AT,
  SUMMARY_INSTRUCTION,
  withRecord,
} from "../compaction"

const question = (id: string): ChatUIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text: `Question ${id}` }],
})
const answer = (id: string): ChatUIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "step-start" }, { type: "text", text: `Answer ${id}`, state: "done" }],
})

describe("the lines a conversation is kept within", () => {
  it("makes room before a step would have to be cut, and leaves room for the turns that follow", () => {
    expect(COMPACT_TO).toBeLessThan(COMPACT_AT)
    expect(COMPACT_AT).toBeLessThan(STEP_FITS_AT)
    expect(STEP_FITS_AT).toBeLessThan(1)
  })
})

describe("buildSummaryRequest", () => {
  it("asks for the summary at the end of the conversation as it stands", () => {
    const context = [{ role: "user" as const, content: "Hi" }]
    const request = buildSummaryRequest(context)
    expect(request.slice(0, -1)).toEqual(context)
    expect(request.at(-1)).toEqual({
      role: "user",
      content: [{ type: "text", text: SUMMARY_INSTRUCTION }],
    })
  })
})

describe("withRecord", () => {
  it("puts the record at the end of the answer being written, and changes nothing it was given", () => {
    const log = [question("u1"), answer("a1")]
    const withIt = withRecord(log, { state: "done", kind: "trimmed" })

    expect(withIt[1]!.parts.at(-1)).toEqual({
      type: "data-compaction",
      data: { state: "done", kind: "trimmed" },
    })
    expect(withIt[0]).toBe(log[0])
    expect(log[1]!.parts).toHaveLength(2)
  })
})

describe("keptFromCandidates", () => {
  it("offers the last two turns before the one being answered, the one that keeps most first", () => {
    const log = ["1", "2", "3", "4"].flatMap((turn) => [question(`u${turn}`), answer(`a${turn}`)])
    expect(keptFromCandidates(log)).toEqual(["u2", "u3", "u4"])
  })

  it("ends on the question being answered, which is always kept", () => {
    expect(keptFromCandidates([question("u1"), answer("a1")])).toEqual(["u1"])
  })
})
