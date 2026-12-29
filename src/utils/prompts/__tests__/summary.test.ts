import { describe, expect, it } from "vitest"
import { getArticleSummaryPrompt, getVideoSummaryPrompt } from "../summary"

describe("summary prompt diagnostics", () => {
  it("counts an article's title as context and its text as content", () => {
    const { diagnostics } = getArticleSummaryPrompt("Frogs", "Frogs are amphibians.")

    expect(diagnostics).toEqual({ contextChars: 5, contentChars: 21 })
  })

  it("counts a video's transcript as content", () => {
    const transcript = "Frogs croak.\nToads hop."
    const { diagnostics } = getVideoSummaryPrompt("French", transcript)

    expect(diagnostics).toEqual({ contextChars: 0, contentChars: transcript.length })
  })
})
