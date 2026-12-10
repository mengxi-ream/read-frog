import { describe, expect, it } from "vitest"
import { estimateTokens } from "../tokens"
import { admitToolOutputs, toToolModelOutput } from "../tool-output"

describe("toToolModelOutput", () => {
  it("gives the model a result's text, as a failure when the tool said so", () => {
    expect(toToolModelOutput({ output: { text: "Frogs." } })).toEqual({
      type: "text",
      value: "Frogs.",
    })
    expect(toToolModelOutput({ output: { text: "No page.", isError: true } })).toEqual({
      type: "error-text",
      value: "No page.",
    })
  })
})

describe("admitToolOutputs", () => {
  const page = (tokens: number) => ({ text: "x".repeat(tokens * 3) })
  const NO_END = Number.POSITIVE_INFINITY
  const tokens = (count: number) => ({ tokens: count, chars: NO_END })
  /** What a step counts of a result: the model's copy of it, as JSON. */
  const countedChars = (output: { text: string }) =>
    JSON.stringify(toToolModelOutput({ output })).length

  it("takes results as they are while there is room for them", () => {
    const admit = admitToolOutputs(tokens(5_000))
    const first = page(2_000)
    const second = page(3_000)
    expect(admit(first, true)).toBe(first)
    expect(admit(second, true)).toBe(second)
  })

  it("cuts the result that passes the room to what is left, and says the answer holds no more", () => {
    const admit = admitToolOutputs(tokens(5_000))
    admit(page(2_000), true)
    const cut = admit(page(4_000), true)
    expect(estimateTokens(cut.text)).toBeLessThanOrEqual(3_000)
    expect(estimateTokens(cut.text)).toBeGreaterThan(2_900)
    expect(cut.text).toContain("this answer has no room for the rest")
    expect(cut.isError).toBeUndefined()
  })

  it("answers with a line to go on without it once next to no room is left", () => {
    const admit = admitToolOutputs(tokens(5_000))
    admit(page(4_950), true)
    expect(admit(page(1_000), true)).toEqual({
      text: expect.stringContaining("no room left") as string,
      isError: true,
    })
    // And every result after it.
    expect(admit(page(10), true).isError).toBe(true)
  })

  // The model has to read what its call did, or it makes the call again.
  it("takes what a call that may have changed something answered, whatever room is left", () => {
    const admit = admitToolOutputs(tokens(1_000))
    const saved = page(3_000)
    expect(admit(saved, false)).toBe(saved)
    // It took the room there was all the same.
    expect(admit(page(500), true).isError).toBe(true)
    expect(admit({ text: "Saved." }, false)).toEqual({ text: "Saved." })
  })

  it("takes everything where nothing limits it", () => {
    const admit = admitToolOutputs(tokens(NO_END))
    const huge = page(1_000_000)
    expect(admit(huge, true)).toBe(huge)
  })

  // Built-in AI holds a step to a number of characters as well as of tokens.
  describe("where characters run out before tokens", () => {
    it("cuts the result that passes the characters left to them", () => {
      const admit = admitToolOutputs({ tokens: NO_END, chars: 20_000 })
      const first = page(4_000)
      expect(admit(first, true)).toBe(first)

      const cut = admit(page(4_000), true)
      expect(cut.text).toContain("this answer has no room for the rest")
      expect(countedChars(first) + countedChars(cut)).toBeLessThanOrEqual(20_000)
      expect(countedChars(first) + countedChars(cut)).toBeGreaterThan(19_900)
      expect(admit(page(10), true).isError).toBe(true)
    })

    it("counts a result as a step does: line breaks and quotes are two characters each as JSON", () => {
      const lines = { text: 'say "frog"\n'.repeat(1_000) }
      expect(countedChars(lines)).toBeGreaterThan(lines.text.length * 1.2)

      const cut = admitToolOutputs({ tokens: NO_END, chars: 5_000 })(lines, true)
      expect(cut.text).toContain("this answer has no room for the rest")
      expect(countedChars(cut)).toBeLessThanOrEqual(5_000)
      expect(countedChars(cut)).toBeGreaterThan(4_900)
    })

    it("does not cut a result in the middle of an emoji", () => {
      const frogs = { text: "🐸".repeat(4_000) }
      const cut = admitToolOutputs({ tokens: NO_END, chars: 3_001 })(frogs, true)
      const kept = cut.text.slice(0, cut.text.indexOf("\n[…cut"))
      expect(kept).toBe("🐸".repeat(kept.length / 2))
      expect(countedChars(cut)).toBeLessThanOrEqual(3_001)
    })
  })
})
