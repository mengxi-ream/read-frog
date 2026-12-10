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

  it("takes results as they are while there is room for them", () => {
    const admit = admitToolOutputs(5_000)
    const first = page(2_000)
    const second = page(3_000)
    expect(admit(first, true)).toBe(first)
    expect(admit(second, true)).toBe(second)
  })

  it("cuts the result that passes the room to what is left, and says the answer holds no more", () => {
    const admit = admitToolOutputs(5_000)
    admit(page(2_000), true)
    const cut = admit(page(4_000), true)
    expect(estimateTokens(cut.text)).toBeLessThanOrEqual(3_000)
    expect(estimateTokens(cut.text)).toBeGreaterThan(2_900)
    expect(cut.text).toContain("this answer has no room for the rest")
    expect(cut.isError).toBeUndefined()
  })

  it("answers with a line to go on without it once next to no room is left", () => {
    const admit = admitToolOutputs(5_000)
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
    const admit = admitToolOutputs(1_000)
    const saved = page(3_000)
    expect(admit(saved, false)).toBe(saved)
    // It took the room there was all the same.
    expect(admit(page(500), true).isError).toBe(true)
    expect(admit({ text: "Saved." }, false)).toEqual({ text: "Saved." })
  })

  it("takes everything where nothing limits the tokens", () => {
    const admit = admitToolOutputs(Number.POSITIVE_INFINITY)
    const huge = page(1_000_000)
    expect(admit(huge, true)).toBe(huge)
  })
})
