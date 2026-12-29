import { describe, expect, it } from "vitest"
import { endChunkAtSentence } from "../segmentation-chunk"

function cues(...texts: string[]) {
  return texts.map((text, index) => ({ text, start: index * 1000, end: (index + 1) * 1000 }))
}

const NEXT = { text: "and so on", start: 60_000, end: 61_000 }

describe("endChunkAtSentence", () => {
  it("leaves the start of a sentence that runs on to the next chunk", () => {
    const chunk = cues("One.", "Two.", "Three (really).", "Four, which goes on", "and on,")

    expect(endChunkAtSentence(chunk, NEXT)).toEqual(chunk.slice(0, 3))
  })

  it("does not shrink a chunk below half for a sentence that ended early", () => {
    const chunk = cues("One.", "two", "three", "four", "five")

    expect(endChunkAtSentence(chunk, NEXT)).toEqual(chunk)
  })

  it("takes no abbreviation for the end of a sentence", () => {
    const chunk = cues("one", "two", "three", "Four.", "asked Dr.", "Smith of the U.S.", "team")

    expect(endChunkAtSentence(chunk, NEXT)).toEqual(chunk.slice(0, 4))
  })

  it.each([
    ["starts with the next caption", { start: 4000, end: 4000 }, { start: 4000, end: 5000 }],
    ["ends after the next caption starts", { start: 4000, end: 5500 }, { start: 5000, end: 6000 }],
  ])("does not end at a sentence that %s", (_name, sentence, following) => {
    const chunk = [
      ...cues("one", "two", "three", "Four."),
      { text: "Yes.", ...sentence },
      { text: "meanwhile", ...following },
    ]

    expect(endChunkAtSentence(chunk, NEXT)).toEqual(chunk.slice(0, 4))
    // The same two captions, with the second one outside the chunk.
    expect(endChunkAtSentence(chunk.slice(0, -1), chunk.at(-1)!)).toEqual(chunk.slice(0, 4))
  })

  it("does not end while an earlier caption is still shown", () => {
    const chunk = [
      ...cues("one", "two", "three", "Four."),
      { text: "a long aside", start: 4000, end: 6500 },
      { text: "Yes.", start: 5000, end: 6000 },
      { text: "and then", start: 6000, end: 7000 },
    ]

    expect(endChunkAtSentence(chunk, NEXT)).toEqual(chunk.slice(0, 4))
  })
})
