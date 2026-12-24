import { describe, expect, it } from "vitest"
import { endChunkAtSentence } from "../segmentation-chunk"

function cues(...texts: string[]) {
  return texts.map((text, index) => ({ text, start: index * 1000, end: (index + 1) * 1000 }))
}

describe("endChunkAtSentence", () => {
  it("leaves the start of a sentence that runs on to the next chunk", () => {
    const chunk = cues("One.", "Two.", "Three (really).", "Four, which goes on", "and on,")

    expect(endChunkAtSentence(chunk)).toEqual(chunk.slice(0, 3))
  })

  it("does not shrink a chunk below half for a sentence that ended early", () => {
    const chunk = cues("One.", "two", "three", "four", "five")

    expect(endChunkAtSentence(chunk)).toBe(chunk)
  })
})
