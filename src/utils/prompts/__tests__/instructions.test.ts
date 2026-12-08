import type { InstructionBlocks } from "../instructions"
import { describe, expect, it } from "vitest"
import { joinInstructions, toHostedAiInstructions } from "../instructions"

const terms = { text: "Terms", cache: false } as const
const input = { text: "Mine: Hola", cache: false } as const

describe("toHostedAiInstructions", () => {
  it("sends a text as it is", () => {
    expect(toHostedAiInstructions("Rules")).toBe("Rules")
    expect(toHostedAiInstructions(undefined)).toBeUndefined()
  })

  const cases: { name: string; blocks: InstructionBlocks; parts: string[] }[] = [
    { name: "one part per block", blocks: ["Rules", "Page"], parts: ["Rules", "Page"] },
    { name: "three blocks as three parts", blocks: ["A", "B", "C"], parts: ["A", "B", "C"] },
    {
      name: "blocks past three in the last part",
      blocks: ["A", "B", "C", "D"],
      parts: ["A", "B", "C\n\nD"],
    },
    {
      name: "an uncached last block as its own part",
      blocks: ["Mine", terms],
      parts: ["Mine", "Terms"],
    },
    {
      name: "an uncached first block and all after it as one part",
      blocks: [input, terms],
      parts: ["Mine: Hola\n\nTerms"],
    },
    {
      name: "the blocks after an uncached one in its part",
      blocks: ["Rules", terms, "Page"],
      parts: ["Rules", "Terms\n\nPage"],
    },
  ]
  for (const { name, blocks, parts } of cases) {
    it(`sends ${name}, which join to the same text`, () => {
      const sent = toHostedAiInstructions(blocks)
      expect(sent).toEqual(parts)
      expect(joinInstructions(sent!)).toBe(joinInstructions(blocks))
    })
  }
})
