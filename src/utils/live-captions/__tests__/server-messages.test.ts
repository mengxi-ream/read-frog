import { describe, expect, it } from "vitest"
import { parseServerMessage } from "../server-messages"

const parse = (message: unknown) => parseServerMessage(JSON.stringify(message))

describe("parseServerMessage", () => {
  it.each([
    { type: "ready", remainingSec: 600 },
    { type: "partial", text: "hello", offsetMs: 0, durationMs: 300 },
    { type: "final", text: "Hello.", offsetMs: 0, durationMs: 500 },
    {
      type: "final",
      text: "Hi. Hello.",
      offsetMs: 0,
      durationMs: 500,
      turns: [
        { speaker: "1", text: "Hi." },
        { speaker: "2", text: " Hello." },
      ],
    },
    { type: "translation", text: "你好。", speaker: "2" },
    { type: "usage", audioMs: 60_000, remainingSec: 540 },
    { type: "ended", reason: "quota_exhausted", remainingSec: 0 },
    { type: "ended", reason: "signed_out", remainingSec: null },
  ])("reads $type", (message) => {
    expect(parse(message)).toEqual(message)
  })

  it("ends the session for a reason it does not know", () => {
    expect(parse({ type: "ended", reason: "new_reason" })).toEqual({
      type: "ended",
      reason: "server_error",
      remainingSec: null,
    })
  })

  it("ignores what it can't read", () => {
    expect(parse({ type: "speaker", name: "A" })).toBeNull()
    expect(parse({ type: "final", text: 1 })).toBeNull()
    expect(parseServerMessage("not json")).toBeNull()
    expect(parseServerMessage(new ArrayBuffer(2))).toBeNull()
  })
})
